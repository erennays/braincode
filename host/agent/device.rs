//! Convert a paired device's narrow commands to the same requests as the owner.
use super::*;
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    selected: Vec<usize>,
    text: String,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Send {
        session: String,
        nonce: String,
        body: String,
    },
    Decide {
        session: String,
        id: u64,
        allow: bool,
    },
    Answer {
        session: String,
        id: u64,
        answers: Vec<Answer>,
    },
    Stop {
        session: String,
    },
    Reconnect {},
}

pub(super) struct Grant<'a> {
    id: &'a str,
    hash: [u8; 32],
    nonce: Option<String>,
}

impl Grant<'_> {
    fn check(&self, db: &Connection, project: i64, chat: i64) -> Result<()> {
        let allowed: bool = db.query_row(
            "SELECT readable AND manageable AND (SELECT enabled FROM phone_access)
             FROM device_grants WHERE id=? AND verifier=? AND pending=0 AND revoked IS NULL AND expires>unixepoch()",
            params![self.id, self.hash], |r| r.get(0),
        ).optional()?.ok_or(Error::Unauthorized)?;
        if !allowed {
            return Err(Error::Forbidden);
        }
        workspace::effective_folder(db, project, Some(chat))?;
        Ok(())
    }

    pub(super) fn authorize(&self, db: &Connection, request: &Request) -> Result<()> {
        self.check(db, request.project, request.chat)?;
        if selected(db, request.chat)? != request.profile {
            return Err(Error::Stale);
        }
        if matches!(request.action, super::Action::Connect { .. }) || self.nonce.is_some() {
            // Browser trust is local. Require a successful interactive connection here.
            let trusted:bool=db.query_row(
                "SELECT EXISTS(SELECT 1 FROM last_agent a JOIN chat_folders f USING(chat,project,folder)
                 WHERE a.chat=? AND a.profile=?)",
                params![request.chat,request.profile], |r|r.get(0),
            )?;
            if !trusted {
                return Err(Error::ProfileUnavailable);
            }
        }
        if let Some(nonce) = &self.nonce {
            let (body, queued) = match &request.action {
                super::Action::Prompt { body, .. } => (body, false),
                super::Action::Enqueue { body, .. } => (body, true),
                _ => return Err(Error::Invalid),
            };
            db.execute("DELETE FROM device_sends WHERE expires<=unixepoch()", [])?;
            if db.execute(
                "INSERT OR IGNORE INTO device_sends VALUES(?,?,?,?,?,unixepoch()+2592000)",
                params![
                    self.id,
                    nonce,
                    request.chat,
                    Sha256::digest(body).as_slice(),
                    queued
                ],
            )? != 1
            {
                return Err(Error::Duplicate);
            }
        }
        Ok(())
    }
}

pub(super) fn remember(
    db: &Connection,
    chat: i64,
    session: &Session,
    access: Access,
) -> Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO last_agent VALUES(?,?,?,?,?,?)",
        params![
            chat,
            session.project,
            session.folder,
            session.status.profile,
            session.status.provider.name(),
            if access == Access::Read {
                "read"
            } else {
                "ask"
            }
        ],
    )?;
    Ok(())
}

impl Pool {
    pub(crate) fn device_view(&self, chat: i64) -> Option<serde_json::Value> {
        let state = self.0.lock().ok()?;
        let s = state.sessions.get(&chat)?;
        let Some(session) = &s.status.session else {
            // The person reconnecting must learn that it failed. A chosen stop stays silent.
            return s
                .status
                .error
                .filter(|e| *e != "cancelled")
                .map(|_| serde_json::json!({"phase":"offline"}));
        };
        Some(
            serde_json::json!({"session":session,"phase":s.status.phase,"stopping":s.control.cancelled(),
            "access":s.status.access,"approval":s.control.waiting().first(),"question":s.control.form()}),
        )
    }

    pub(crate) fn device(
        &self,
        db: Connection,
        id: &str,
        hash: [u8; 32],
        project: i64,
        chat: i64,
        action: Action,
    ) -> Result<bool> {
        let state = self.0.lock().map_err(|_| Error::Agent)?;
        let mut grant = Grant {
            id,
            hash,
            nonce: None,
        };
        grant.check(&db, project, chat)?;
        let live = state
            .sessions
            .get(&chat)
            .filter(|s| s.status.phase != "offline");
        let profile = selected(&db, chat)?.ok_or(Error::ProfileUnavailable)?;
        let current = |session: String| {
            live.filter(|s| {
                s.status.session.as_ref() == Some(&session)
                    && s.status.profile == profile
                    && !s.control.cancelled()
            })
            .ok_or(Error::Stale)
        };
        let running = |session| {
            current(session).and_then(|s| {
                (s.status.phase == "running")
                    .then_some(s)
                    .ok_or(Error::Stale)
            })
        };
        let action = match action {
            Action::Reconnect {} => {
                if live.is_some() {
                    return Err(Error::Stale);
                }
                let (name, access): (String, String) = db
                    .query_row(
                        "SELECT provider,access FROM last_agent WHERE chat=? AND profile=?",
                        params![chat, profile],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?
                    .ok_or(Error::ProfileUnavailable)?;
                let provider = Provider::ALL
                    .into_iter()
                    .find(|p| p.name() == name)
                    .ok_or(Error::ProfileUnavailable)?;
                let path = crate::profiles::path(&db, &profile)?;
                let quota = crate::profiles::quota_key(provider.name(), path.as_deref());
                if usage::exhausted(&db, &quota, None)? {
                    return Err(Error::Quota);
                }
                super::Action::Connect {
                    provider,
                    access: if access == "ask" {
                        Access::Ask
                    } else {
                        Access::Read
                    },
                }
            }
            Action::Send {
                session,
                nonce,
                body,
            } => {
                if nonce.is_empty()
                    || nonce.len() > 64
                    || body.trim().is_empty()
                    || body.chars().count() > 120_000
                {
                    return Err(Error::Invalid);
                }
                let receipt = db
                    .query_row(
                        "SELECT chat=? AND digest=?,queued FROM device_sends
                     WHERE device=? AND nonce=? AND expires>unixepoch()",
                        params![chat, Sha256::digest(&body).as_slice(), id, nonce],
                        |r| Ok((r.get::<_, bool>(0)?, r.get(1)?)),
                    )
                    .optional()?;
                if let Some((same, queued)) = receipt {
                    return if same {
                        Ok(queued)
                    } else {
                        Err(Error::Duplicate)
                    };
                }
                grant.nonce = Some(nonce);
                let s = &current(session)?.status;
                match s.phase {
                    "running" => super::Action::Enqueue {
                        body,
                        files: vec![],
                        steer: false,
                    },
                    "ready" => super::Action::Prompt {
                        draft_version: None,
                        body,
                        provider: Some(s.provider),
                        access: Some(s.access),
                        model: s.models.current.clone(),
                        effort: s.effort.clone(),
                        files: vec![],
                        run: None,
                        plan: false,
                        handoff: None,
                    },
                    _ => return Err(Error::Running),
                }
            }
            Action::Stop { session } => {
                if !matches!(current(session)?.status.phase, "running" | "connecting") {
                    return Err(Error::Stale);
                }
                super::Action::Cancel
            }
            Action::Decide { session, id, allow } => {
                let s = running(session)?;
                if s.control.waiting().first().map(|a| a.id) != Some(id) {
                    return Err(Error::Stale);
                }
                super::Action::Decide {
                    id,
                    allow,
                    always: false,
                }
            }
            Action::Answer {
                session,
                id,
                answers,
            } => {
                running(session)?;
                super::Action::Answer {
                    id,
                    answers: answers
                        .into_iter()
                        .map(|a| crate::questions::Answer::plain(a.selected, a.text))
                        .collect(),
                }
            }
        };
        let queued = matches!(action, super::Action::Enqueue { .. });
        let revision = Some(db.query_row("SELECT revision FROM settings", [], |r| r.get(0))?);
        let request = Request {
            project,
            chat,
            profile: Some(profile),
            revision,
            action,
            comparison: false,
            scheduled: false,
            previous: None,
        };
        dispatch_locked(self.clone(), db, state, request, None, Some(grant))?;
        Ok(queued)
    }
}
