use crate::activity::Reply;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Deserialize, Serialize)]
pub struct Choice {
    label: String,
    #[serde(default)]
    description: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct Question {
    question: String,
    options: Vec<Choice>,
    multiple: bool,
    #[serde(skip)]
    key: String,
}

#[derive(Clone, Serialize)]
pub struct Form {
    pub id: u64,
    pub questions: Vec<Question>,
    #[serde(skip)]
    pub token: Value,
}

#[derive(Deserialize)]
pub struct Answer {
    selected: Vec<usize>,
    text: String,
}

pub struct Submission {
    pub token: Value,
    pub answers: Value,
    history: Vec<(String, String)>,
}

impl Submission {
    pub fn record(&self, reply: &mut Reply) {
        for (i, (title, detail)) in self.history.iter().enumerate() {
            let id = format!("question-{}-{i}", self.token["id"]);
            reply.begin(&id, "other", title, detail);
            reply.end(&id, "done");
        }
    }
}

impl Form {
    pub fn parse(token: Value, rows: &Value) -> Option<Self> {
        let claude = token.get("input").is_some();
        let rows = rows.as_array()?;
        if !(1..=12).contains(&rows.len())
            || token["id"].is_null()
            || rows.iter().map(|r| r.to_string().len()).sum::<usize>() > 65536
        {
            return None;
        }
        let mut questions = Vec::<Question>::new();
        for row in rows {
            let question = row["question"].as_str()?;
            let key = if claude {
                question
            } else {
                row["id"].as_str()?
            };
            if key.trim().is_empty()
                || question.trim().is_empty()
                || row["isSecret"] == true
                || questions.iter().any(|q| q.key == key)
            {
                return None;
            }
            let options: Vec<Choice> = if row["options"].is_null() {
                Vec::new()
            } else {
                serde_json::from_value(row["options"].clone()).ok()?
            };
            if options.len() > 32
                || options.iter().enumerate().any(|(i, option)| {
                    option.label.trim().is_empty()
                        || options[..i].iter().any(|o| o.label == option.label)
                })
            {
                return None;
            }
            questions.push(Question {
                question: question.into(),
                key: key.into(),
                options,
                multiple: row["multiSelect"] == true,
            });
        }
        Some(Self {
            id: getrandom::u64().ok()? & ((1 << 53) - 1),
            token,
            questions,
        })
    }

    pub fn submit(&self, input: &[Answer]) -> Option<Submission> {
        if self.questions.len() != input.len() {
            return None;
        }
        let mut answers = json!({});
        let mut history = Vec::new();
        for (q, a) in self.questions.iter().zip(input) {
            let text = a.text.trim();
            if a.text.len() > 16384
                || (!q.multiple && a.selected.len() > 1)
                || (!text.is_empty() && !a.selected.is_empty())
            {
                return None;
            }
            let mut values = Vec::new();
            for i in &a.selected {
                let label = q.options.get(*i)?.label.as_str();
                if values.contains(&label) {
                    return None;
                }
                values.push(label);
            }
            if !text.is_empty() {
                values.push(text);
            }
            if values.is_empty() {
                return None;
            }
            let summary = values.join(", ");
            answers[&q.key] = if self.token.get("input").is_some() {
                json!(summary)
            } else {
                json!({"answers":values})
            };
            history.push((q.question.clone(), summary));
        }
        Some(Submission {
            token: self.token.clone(),
            answers,
            history,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_secret_fields_and_ambiguous_keys() {
        let token = json!({"id":1});
        let row = json!({"id":"a","question":"Which platform?"});
        assert!(Form::parse(token.clone(), &json!([row, row])).is_none());
        assert!(
            Form::parse(token, &json!([{"id":"b","question":"Key","isSecret":true}])).is_none()
        );
    }
}
