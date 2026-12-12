//! Read the pre-rename `KENNY_*` variables as their `VESTA_*` names.
//!
//! Runs first thing in `main`, before clap or any module reads the environment:
//! every `KENNY_<NAME>` whose `VESTA_<NAME>` is unset is copied across, so the
//! rest of the agent reads only `VESTA_*`. When both are set, `VESTA_*` wins.
//! The returned notices are logged once tracing is up. The fallback stays: an
//! agent that loses its server cannot be reached to repair it (ARCHITECTURE §15).

const LEGACY_PREFIX: &str = "KENNY_";
const PREFIX: &str = "VESTA_";

/// Pure core: what to set and what to report, given the current variables.
pub fn plan(vars: &[(String, String)]) -> (Vec<(String, String)>, Vec<String>) {
    let mut set = Vec::new();
    let mut notices = Vec::new();
    let mut legacy: Vec<&(String, String)> = vars
        .iter()
        .filter(|(k, _)| k.starts_with(LEGACY_PREFIX))
        .collect();
    legacy.sort();
    for (key, value) in legacy {
        let current = format!("{PREFIX}{}", &key[LEGACY_PREFIX.len()..]);
        match vars.iter().find(|(k, _)| *k == current) {
            None => {
                set.push((current.clone(), value.clone()));
                notices.push(format!(
                    "{key} is deprecated and is read as {current}; set {current} instead"
                ));
            }
            Some((_, v)) if v != value => {
                notices.push(format!(
                    "{key} and {current} are both set and differ; using {current}"
                ));
            }
            Some(_) => {}
        }
    }
    (set, notices)
}

/// Apply [`plan`] to the process environment. Call before any other thread exists.
pub fn adopt_legacy_env() -> Vec<String> {
    let vars: Vec<(String, String)> = std::env::vars().collect();
    let (set, notices) = plan(&vars);
    for (k, v) in set {
        std::env::set_var(k, v);
    }
    notices
}

#[cfg(test)]
mod tests {
    use super::plan;

    fn v(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn a_legacy_variable_is_read_under_its_new_name() {
        let (set, notices) = plan(&v(&[("KENNY_SERVER", "wss://h/agent/ws")]));
        assert_eq!(set, v(&[("VESTA_SERVER", "wss://h/agent/ws")]));
        assert!(notices[0].contains("set VESTA_SERVER instead"));
    }

    #[test]
    fn the_new_name_wins_and_the_conflict_is_reported() {
        let (set, notices) = plan(&v(&[("KENNY_AGENT_ID", "a"), ("VESTA_AGENT_ID", "b")]));
        assert!(set.is_empty());
        assert!(notices[0].contains("both set and differ"));
    }

    #[test]
    fn agreeing_and_unrelated_variables_are_left_alone() {
        let (set, notices) = plan(&v(&[
            ("KENNY_TOKEN", "t"),
            ("VESTA_TOKEN", "t"),
            ("PATH", "/bin"),
        ]));
        assert!(set.is_empty() && notices.is_empty());
    }
}
