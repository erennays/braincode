//! One short answer from the conversation's own agent, outside the conversation.
use super::*;
use rusqlite::OptionalExtension;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Title,
    Commit,
}

#[derive(Deserialize)]
pub struct Input {
    project: i64,
    chat: i64,
    folder: String,
    kind: Kind,
}

#[derive(Serialize)]
pub struct Output {
    text: String,
}

static BUSY: Mutex<()> = Mutex::new(());

pub async fn handle(Json(input): Json<Input>) -> Result<Json<Output>> {
    tokio::task::spawn_blocking(move || {
        let _one = BUSY.try_lock().map_err(|_| Error::Running)?;
        write(input).map(|text| Json(Output { text }))
    })
    .await
    .map_err(|_| Error::Agent)?
}

fn clip(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

fn write(input: Input) -> Result<String> {
    let data = folders::data_dir()?;
    let db = workspace::connection(&data)?;
    let _lease = crate::maintenance::work(&db)?;
    let folder = workspace::effective_folder(&db, input.project, Some(input.chat))?;
    if folder != input.folder {
        return Err(Error::Stale);
    }
    // Only the agent the user already chose for this conversation may read its text.
    let key = selected(&db, input.chat)?.ok_or(Error::ProfileUnavailable)?;
    let provider = Provider::ALL
        .into_iter()
        .find(|p| crate::profiles::check(&db, input.project, *p, &key).is_ok())
        .ok_or(Error::ProfileUnavailable)?;
    // The rest cannot promise to leave files alone, and nobody would see what they do here.
    if base_capabilities(provider).verified_read_only != Support::Supported {
        return Err(Error::Forbidden);
    }
    let path = crate::profiles::path(&db, &key)?;
    let quota = crate::profiles::quota_key(provider.name(), path.as_deref());
    if usage::exhausted(&db, &quota, None)? {
        return Err(Error::Quota);
    }
    let body = match input.kind {
        Kind::Title => {
            // Notes that were only saved, or went to another account, stay here.
            let texts: [String; 2] = db
                .query_row(
                    "SELECT (SELECT body FROM messages WHERE chat=m.chat AND id<m.id ORDER BY id DESC LIMIT 1),
                     m.body FROM agent_replies r JOIN messages m ON m.id=r.message
                     WHERE m.chat=? AND r.profile=? ORDER BY m.id LIMIT 1",
                    params![input.chat, key],
                    |r| Ok([r.get(0)?, r.get(1)?]),
                )
                .optional()?
                .ok_or(Error::ProfileUnavailable)?;
            let quoted: Vec<_> = texts.iter().map(|text| clip(text, 1500)).collect();
            format!(
                "Name the conversation below in at most six words, in the language of its first message. Do not use tools and do not answer the conversation. Reply with the name only, without quotes.\n\n<conversation>\n{}\n</conversation>",
                quoted.join("\n\n")
            )
        }
        Kind::Commit => format!(
            "Write a Git commit message for the changes below. The first line has at most 72 characters and says what the change does. Add a short body only if the reason is not obvious. Follow the language and style of the recent subjects. Do not use tools. Reply with the message only.\n\n{}",
            crate::git::changes(&crate::git::repository(
                input.project,
                Some(input.chat),
                &folder
            )?)?
        ),
    };
    // An empty folder keeps project instructions and files out of this request.
    let empty = data.join("brief");
    std::fs::create_dir_all(&empty).map_err(|_| Error::Storage)?;
    let empty = folders::printable(&empty)?;
    let control = Control::default();
    let (path, access) = (path.as_deref(), Access::Read);
    let acp = |argv: transport::Result<Vec<String>>, required| {
        acp::Client::connect(
            &empty,
            control.clone(),
            &argv?,
            required,
            None,
            &Default::default(),
        )
        .map(Client::Acp)
    };
    let connected = match provider {
        Provider::Acp => acp(acp::command(path), None),
        Provider::Antigravity => acp(acp::antigravity(path), Some(("mode", "default"))),
        Provider::Copilot => acp(acp::copilot(path, access), Some(("allow_all", "off"))),
        Provider::Claude => claude::Client::connect(
            path,
            &empty,
            control.clone(),
            access,
            &mut Default::default(),
        )
        .map(Client::Claude),
        Provider::Codex => codex::Client::connect(
            path,
            &empty,
            control.clone(),
            access,
            &Default::default(),
            &Default::default(),
        )
        .map(Client::Codex),
    };
    let mut client = connected.map_err(|_| Error::Agent)?;
    let models = client.models();
    // A small model is enough for one sentence.
    let small = ["haiku", "luna", "mini", "flash"].iter().find_map(|name| {
        models.choices.iter().find(|m| {
            m.id.to_ascii_lowercase()
                .split(['-', '.', '/'])
                .any(|p| p == *name)
        })
    });
    let model = small
        .map(|m| m.id.clone())
        .or_else(|| models.current.clone())
        .or_else(|| models.choices.first().map(|m| m.id.clone()));
    let effort = models
        .choices
        .iter()
        .find(|m| Some(&m.id) == model.as_ref())
        .and_then(|m| {
            let low = m.efforts.iter().find(|e| *e == "low").cloned();
            low.or_else(|| m.default_effort.clone())
        });
    let mut reply = Reply::default();
    let begun = Instant::now();
    let turn = Turn {
        planning: false,
        body: &body,
        files: &[],
        model: model.as_deref(),
        effort: effort.as_deref(),
        access,
        guard: None,
    };
    let result = client.prompt(&turn, &mut reply, |_| {
        begun.elapsed() < Duration::from_secs(60)
    });
    let _ = client.report().save(&db, &quota, None, model.as_deref());
    match result {
        Ok(()) => {}
        Err("billingRequired") => return Err(Error::BillingRequired),
        Err("quota") => return Err(Error::Quota),
        Err(_) => return Err(Error::Agent),
    }
    let text = reply.text.trim().trim_matches('`').trim();
    let text = match input.kind {
        Kind::Title => {
            let line = text.lines().next().unwrap_or_default();
            clip(line.trim_matches(['"', '“', '”', '\'', '*', '.', ' ']), 60)
        }
        Kind::Commit => clip(text, 5000),
    };
    if text.trim().is_empty() {
        return Err(Error::Agent);
    }
    Ok(text)
}
