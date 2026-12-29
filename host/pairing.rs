use crate::{
    folders,
    workspace::{self, Error, Result},
};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::post,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt::Write;

const INVITATION_SECONDS: i64 = 10 * 60;
const SESSION_SECONDS: i64 = 30 * 24 * 60 * 60;
const COOKIE: &str = "braincode_device";

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    List,
    Invite {
        name: String,
        #[serde(default)]
        readable: bool,
    },
    Manage {
        id: String,
        enabled: bool,
    },
    Revoke {
        id: String,
    },
}

#[derive(Serialize)]
struct Grant {
    id: String,
    name: String,
    pending: bool,
    readable: bool,
    manageable: bool,
    updated: i64,
    expires: i64,
}

#[derive(Serialize)]
pub struct Inventory {
    grants: Vec<Grant>,
    invitation: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Exchange {
    invitation: String,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum DeviceAction {
    Status,
    View {
        project: Option<i64>,
        chat: Option<i64>,
        before: Option<i64>,
        revision: Option<String>,
    },
    Disconnect,
    Control {
        project: i64,
        chat: i64,
        action: crate::agent::device::Action,
    },
}

fn random_hex<const N: usize>() -> Result<String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| Error::Storage)?;
    let mut value = String::with_capacity(2 * N);
    for byte in bytes {
        write!(value, "{byte:02x}").expect("writing to a string cannot fail");
    }
    Ok(value)
}

fn verifier(value: &str) -> Result<[u8; 32]> {
    if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(Error::Unauthorized);
    }
    Ok(Sha256::digest(value.as_bytes()).into())
}

async fn database<T: Send + 'static>(
    operation: impl FnOnce(Connection) -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(move || {
        let db = workspace::connection(&folders::data_dir()?)?;
        operation(db)
    })
    .await
    .map_err(|_| Error::Storage)?
}

fn manage(db: &mut Connection, action: Action) -> Result<Inventory> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute("DELETE FROM device_grants WHERE expires <= unixepoch()", [])?;
    let mut invitation = None;
    match action {
        Action::List => {}
        Action::Invite { name, readable } => {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
                return Err(Error::Invalid);
            }
            let secret = random_hex::<32>()?;
            tx.execute(
                "INSERT INTO device_grants(id,name,verifier,readable,pending,updated,expires)
                 VALUES(?,?,?,?,1,unixepoch(),unixepoch()+?)",
                params![
                    random_hex::<16>()?,
                    name,
                    verifier(&secret)?,
                    readable,
                    INVITATION_SECONDS
                ],
            )?;
            invitation = Some(secret);
        }
        Action::Manage { id, enabled } => {
            if tx.execute(
                "UPDATE device_grants SET manageable=?
                 WHERE id=? AND pending=0 AND revoked IS NULL AND readable=1",
                params![enabled, id],
            )? != 1
            {
                return Err(Error::Stale);
            }
        }
        Action::Revoke { id } => {
            tx.execute(
                "UPDATE device_grants SET revoked=unixepoch(),verifier=NULL WHERE id=? AND revoked IS NULL",
                [id],
            )?;
        }
    }
    let grants = tx
        .prepare(
            "SELECT id,name,pending,updated,expires,readable,manageable FROM device_grants WHERE revoked IS NULL ORDER BY updated DESC,id",
        )?
        .query_map([], |row| {
            Ok(Grant {
                id: row.get(0)?,
                name: row.get(1)?,
                pending: row.get(2)?,
                updated: row.get(3)?,
                expires: row.get(4)?,
                readable: row.get(5)?,
                manageable: row.get(6)?,
            })
        })?
        .collect::<std::result::Result<_, _>>()?;
    tx.commit()?;
    Ok(Inventory { grants, invitation })
}

#[derive(Serialize)]
pub struct Panel {
    port: u16,
    #[serde(flatten)]
    inventory: Inventory,
}

pub async fn admin(State(port): State<u16>, Json(action): Json<Action>) -> Result<Json<Panel>> {
    database(move |mut db| {
        Ok(Json(Panel {
            port,
            inventory: manage(&mut db, action)?,
        }))
    })
    .await
}

fn claim(db: &Connection, invitation: &str, credential: &str) -> Result<String> {
    // A single conditional write consumes the invitation even under concurrent requests.
    db.query_row(
        "UPDATE device_grants SET pending=0,verifier=?,updated=unixepoch(),expires=unixepoch()+?
         WHERE verifier=? AND pending=1 AND expires>unixepoch() RETURNING id",
        params![
            verifier(credential)?,
            SESSION_SECONDS,
            verifier(invitation)?
        ],
        |row| row.get(0),
    )
    .optional()?
    .ok_or(Error::Unauthorized)
}

fn cookie(id: &str, credential: &str) -> String {
    let age = if credential.is_empty() {
        0
    } else {
        SESSION_SECONDS
    };
    format!(
        "{COOKIE}={credential}; Path=/api/device/{id}; Max-Age={age}; Secure; HttpOnly; SameSite=Strict"
    )
}

async fn exchange(Json(request): Json<Exchange>) -> Result<Response> {
    database(move |db| {
        let credential = random_hex::<32>()?;
        let id = claim(&db, &request.invitation, &credential)?;
        Ok(([(header::SET_COOKIE, cookie(&id, &credential))], Json(id)).into_response())
    })
    .await
}

fn check(db: &Connection, id: &str, credential: &str, action: &DeviceAction) -> Result<String> {
    let hash = verifier(credential)?;
    let name = match action {
        DeviceAction::Control { .. } | DeviceAction::Status | DeviceAction::View { .. } => {
            let (name, renew): (String, bool) = db
                .query_row(
                    "SELECT name,updated<=unixepoch()-60 FROM device_grants
                 WHERE id=? AND verifier=? AND pending=0 AND expires>unixepoch()",
                    params![id, hash],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?
                .ok_or(Error::Unauthorized)?;
            if renew {
                db.execute(
                    "UPDATE device_grants SET updated=unixepoch(),expires=unixepoch()+?
                    WHERE id=? AND verifier=?",
                    params![SESSION_SECONDS, id, hash],
                )?;
            }
            return Ok(name);
        }
        DeviceAction::Disconnect => db.query_row(
            "UPDATE device_grants SET revoked=unixepoch(),verifier=NULL
             WHERE id=? AND verifier=? AND pending=0 AND expires>unixepoch() RETURNING name",
            params![id, hash],
            |row| row.get(0),
        ),
    };
    name.optional()?.ok_or(Error::Unauthorized)
}

async fn device(
    State(agents): State<crate::agent::Pool>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(action): Json<DeviceAction>,
) -> Result<Response> {
    let credential = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
        .and_then(|values| {
            values.split(';').find_map(|item| {
                let (name, value) = item.trim().split_once('=')?;
                (name == COOKIE).then(|| value.to_owned())
            })
        })
        .ok_or(Error::Unauthorized)?;
    database(move |mut db| {
        if let DeviceAction::Control { project, chat, action } = action {
            let queued = agents.device(db, &id, verifier(&credential)?, project, chat, action)?;
            return Ok(Json(serde_json::json!({"queued": queued})).into_response());
        }
        let disconnect = matches!(action, DeviceAction::Disconnect);
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let name = check(&tx, &id, &credential, &action)?;
        let response = if let DeviceAction::View {
            project,
            chat,
            before,
            revision,
        } = action
        {
            let (readable, manageable) = tx.query_row(
                "SELECT readable,manageable AND (SELECT enabled FROM phone_access) FROM device_grants WHERE id=?",
                [&id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            let view = crate::reader::view(&tx, name, readable, project, chat, before)?;
            tx.commit()?;
            let response = view.response(&agents, manageable, revision.and_then(|s| s.parse().ok()));
            // Never wait for the pool under the SQLite writer lock. Recheck after reading live requests.
            if manageable && chat.is_some() {
                let active: bool = db.query_row(
                    "SELECT manageable AND (SELECT enabled FROM phone_access) FROM device_grants
                     WHERE id=? AND verifier=? AND expires>unixepoch()",
                    params![id, verifier(&credential)?], |row| row.get(0),
                ).optional()?.ok_or(Error::Unauthorized)?;
                if !active { return Err(Error::Forbidden); }
            }
            response
        } else {
            tx.commit()?;
            Json(name).into_response()
        };
        let next = if disconnect { "" } else { &credential };
        Ok(([(header::SET_COOKIE, cookie(&id, next))], response).into_response())
    })
    .await
}

// Keep owner operations and workspace routes out of the paired client API.
pub fn client_routes(agents: crate::agent::Pool) -> Router {
    Router::new()
        .route("/api/pair", post(exchange))
        .route("/api/device/{id}", post(device).with_state(agents))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("pairing.sql")).unwrap();
        db.execute_batch("ALTER TABLE device_grants ADD COLUMN manageable INTEGER DEFAULT 0")
            .unwrap();
        db
    }

    fn invite(db: &mut Connection) -> String {
        manage(
            db,
            Action::Invite {
                name: "Browser".into(),
                readable: false,
            },
        )
        .unwrap()
        .invitation
        .unwrap()
    }

    #[test]
    fn expiration_is_checked_before_exchange_and_before_renewal() {
        let mut db = setup();
        let secret = invite(&mut db);
        let token = random_hex::<32>().unwrap();
        let expire = |db: &Connection| {
            db.execute("UPDATE device_grants SET expires=unixepoch()", [])
                .unwrap()
        };
        expire(&db);
        assert_eq!(claim(&db, &secret, &token), Err(Error::Unauthorized));
        let secret = invite(&mut db);
        let id = claim(&db, &secret, &token).unwrap();
        assert_eq!(
            check(&db, &id, &secret, &DeviceAction::Status),
            Err(Error::Unauthorized)
        );
        assert_eq!(
            check(&db, &id, &token, &DeviceAction::Status).unwrap(),
            "Browser"
        );
        expire(&db);
        assert_eq!(
            check(&db, &id, &token, &DeviceAction::Status),
            Err(Error::Unauthorized)
        );
        assert!(manage(&mut db, Action::List).unwrap().grants.is_empty());
    }

    #[test]
    fn credentials_are_scoped_to_one_grant_and_never_listed() {
        let mut db = setup();
        let first = invite(&mut db);
        let second = invite(&mut db);
        let token = random_hex::<32>().unwrap();
        let id = claim(&db, &first, &token).unwrap();
        let other = claim(&db, &second, &random_hex::<32>().unwrap()).unwrap();
        assert_eq!(
            check(&db, &other, &token, &DeviceAction::Disconnect),
            Err(Error::Unauthorized)
        );
        let list = serde_json::to_string(&manage(&mut db, Action::List).unwrap()).unwrap();
        for value in [first, second, token.clone()] {
            assert!(!list.contains(&value));
        }
        check(&db, &id, &token, &DeviceAction::Disconnect).unwrap();
        assert_eq!(
            check(&db, &id, &token, &DeviceAction::Status),
            Err(Error::Unauthorized)
        );
        assert_eq!(manage(&mut db, Action::List).unwrap().grants[0].id, other);
    }
}
