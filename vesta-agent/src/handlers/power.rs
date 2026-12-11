//! `power_set` and `power_features_set` — change how the host sleeps.
//!
//! Both answer `{ok, power}`, the `power` section read back after the change
//! (`telemetry::collectors::power`), so the caller sees what the machine now does
//! rather than what it was asked to do. Windows only; every other OS answers
//! `unsupported`. The argument check is pure and runs everywhere, so the shared
//! decision vectors (`docs/fixtures/vectors/power_set_args.json`) run on Linux CI.

#[cfg(windows)]
use serde_json::json;
use serde_json::{Map, Value};

use crate::protocol::ErrorCode;
use crate::telemetry::collectors::power::parse_guid;

/// Upper bound on every timer, in seconds (one day).
pub const TIMER_MAX_S: u64 = 86_400;
/// The shortest idle time `power_set` lets a host go to sleep after; `0` (never) is
/// always allowed. A host that sleeps sooner is out of reach for most of the day,
/// and vesta has no way to wake it.
pub const SLEEP_FLOOR_S: u64 = 600;

const TIMER_KEYS: [&str; 3] = ["display_off_s", "sleep_s", "hibernate_after_sleep_s"];

/// One power source's requested timers; `None` leaves a timer unchanged.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TimerChange {
    pub display_off_s: Option<u32>,
    pub sleep_s: Option<u32>,
    pub hibernate_after_sleep_s: Option<u32>,
}

impl TimerChange {
    fn is_empty(&self) -> bool {
        self.display_off_s.is_none()
            && self.sleep_s.is_none()
            && self.hibernate_after_sleep_s.is_none()
    }
}

/// A validated `power_set` call.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PowerSet {
    pub scheme: Option<u128>,
    pub ac: Option<TimerChange>,
    pub dc: Option<TimerChange>,
}

/// A validated `power_features_set` call.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PowerFeatures {
    pub hibernate: Option<bool>,
    pub fast_startup: Option<bool>,
}

fn bad(msg: impl Into<String>) -> (ErrorCode, String) {
    (ErrorCode::BadArgs, msg.into())
}

fn object<'a>(args: &'a Value, tool: &str) -> Result<&'a Map<String, Value>, (ErrorCode, String)> {
    args.as_object()
        .ok_or_else(|| bad(format!("{tool}: args must be an object")))
}

fn timers(value: &Value, source: &str) -> Result<TimerChange, (ErrorCode, String)> {
    let map = value
        .as_object()
        .ok_or_else(|| bad(format!("power_set: {source} must be an object of timers")))?;
    let mut change = TimerChange::default();
    for (key, v) in map {
        if !TIMER_KEYS.contains(&key.as_str()) {
            return Err(bad(format!("power_set: unknown timer {source}.{key}")));
        }
        let secs = v
            .as_u64()
            .filter(|s| *s <= TIMER_MAX_S)
            .ok_or_else(|| {
                bad(format!(
                    "power_set: {source}.{key} must be a whole number of seconds from 0 to {TIMER_MAX_S}"
                ))
            })?;
        if key == "sleep_s" && secs != 0 && secs < SLEEP_FLOOR_S {
            return Err((
                ErrorCode::Blocked,
                format!(
                    "power_set: {source}.sleep_s {secs} is under the {SLEEP_FLOOR_S} s floor \
                     (a host that sleeps that soon is out of reach; use 0 for never)"
                ),
            ));
        }
        let secs = secs as u32;
        match key.as_str() {
            "display_off_s" => change.display_off_s = Some(secs),
            "sleep_s" => change.sleep_s = Some(secs),
            _ => change.hibernate_after_sleep_s = Some(secs),
        }
    }
    if change.is_empty() {
        return Err(bad(format!("power_set: {source} names no timer")));
    }
    Ok(change)
}

/// Check `power_set`'s arguments. Pure: the shared vectors drive it on every OS.
pub fn validate_set(args: &Value) -> Result<PowerSet, (ErrorCode, String)> {
    let map = object(args, "power_set")?;
    let mut out = PowerSet::default();
    for (key, value) in map {
        match key.as_str() {
            "scheme" => {
                let text = value.as_str().unwrap_or_default();
                out.scheme = Some(parse_guid(text).ok_or_else(|| {
                    bad("power_set: scheme must be a scheme guid from the power section")
                })?);
            }
            "ac" => out.ac = Some(timers(value, "ac")?),
            "dc" => out.dc = Some(timers(value, "dc")?),
            other => return Err(bad(format!("power_set: unknown argument {other}"))),
        }
    }
    if out.scheme.is_none() && out.ac.is_none() && out.dc.is_none() {
        return Err(bad("power_set: give scheme, ac or dc"));
    }
    Ok(out)
}

/// Check `power_features_set`'s arguments.
pub fn validate_features(args: &Value) -> Result<PowerFeatures, (ErrorCode, String)> {
    let map = object(args, "power_features_set")?;
    let mut out = PowerFeatures::default();
    for (key, value) in map {
        let flag = value
            .as_bool()
            .ok_or_else(|| bad(format!("power_features_set: {key} must be true or false")))?;
        match key.as_str() {
            "hibernate" => out.hibernate = Some(flag),
            "fast_startup" => out.fast_startup = Some(flag),
            other => return Err(bad(format!("power_features_set: unknown argument {other}"))),
        }
    }
    if out.hibernate.is_none() && out.fast_startup.is_none() {
        return Err(bad("power_features_set: give hibernate or fast_startup"));
    }
    Ok(out)
}

/// `power_set` — scheme and timers.
pub async fn set(args: Value) -> Result<Value, (ErrorCode, String)> {
    let change = validate_set(&args)?;
    #[cfg(windows)]
    {
        windows_impl::set(&change)
    }
    #[cfg(not(windows))]
    {
        let _ = change;
        Err(unsupported("power_set"))
    }
}

/// `power_features_set` — hibernation and fast startup.
pub async fn features_set(args: Value) -> Result<Value, (ErrorCode, String)> {
    let change = validate_features(&args)?;
    #[cfg(windows)]
    {
        windows_impl::features_set(change)
    }
    #[cfg(not(windows))]
    {
        let _ = change;
        Err(unsupported("power_features_set"))
    }
}

#[cfg(not(windows))]
fn unsupported(tool: &str) -> (ErrorCode, String) {
    (
        ErrorCode::Unsupported,
        format!("{tool} is not available on this operating system"),
    )
}

/// The section read back, as the tools answer it.
#[cfg(windows)]
fn answer() -> Value {
    json!({ "ok": true, "power": crate::telemetry::collectors::power::collect().into_value() })
}

#[cfg(windows)]
mod windows_impl {
    use super::*;
    use crate::telemetry::collectors::power::windows_impl as read;
    use windows::core::{GUID, PCWSTR};
    use windows::Win32::Foundation::{ERROR_SUCCESS, WIN32_ERROR};
    use windows::Win32::System::Power::{
        PowerSetActiveScheme, PowerWriteACValueIndex, PowerWriteDCValueIndex,
    };
    use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_LOCAL_MACHINE, REG_DWORD};

    fn check(rc: WIN32_ERROR, what: &str) -> Result<(), (ErrorCode, String)> {
        if rc == ERROR_SUCCESS {
            Ok(())
        } else {
            Err((
                ErrorCode::ExecFailed,
                format!("{what} failed (error {})", rc.0),
            ))
        }
    }

    fn refuse_unsupported(verb: &str, tool: &str) -> Result<(), (ErrorCode, String)> {
        let power = crate::telemetry::collectors::power::collect().into_value();
        match power["unsupported"][verb].as_str() {
            Some(reason) => Err((
                ErrorCode::Unsupported,
                format!("{tool}: {verb} is not available on this host ({reason})"),
            )),
            None => Ok(()),
        }
    }

    fn write(
        scheme: &GUID,
        sub: &GUID,
        setting: &GUID,
        ac: bool,
        value: u32,
    ) -> Result<(), (ErrorCode, String)> {
        // SAFETY: GUID pointers outlive the call.
        let rc = unsafe {
            if ac {
                PowerWriteACValueIndex(None, scheme, Some(sub), Some(setting), value)
            } else {
                WIN32_ERROR(PowerWriteDCValueIndex(
                    None,
                    scheme,
                    Some(sub),
                    Some(setting),
                    value,
                ))
            }
        };
        check(rc, "writing a power setting")
    }

    fn apply_timers(
        scheme: &GUID,
        change: TimerChange,
        ac: bool,
    ) -> Result<(), (ErrorCode, String)> {
        if let Some(v) = change.display_off_s {
            write(scheme, &read::VIDEO_SUBGROUP, &read::VIDEO_IDLE, ac, v)?;
        }
        if let Some(v) = change.sleep_s {
            write(scheme, &read::SLEEP_SUBGROUP, &read::STANDBY_IDLE, ac, v)?;
        }
        if let Some(v) = change.hibernate_after_sleep_s {
            write(scheme, &read::SLEEP_SUBGROUP, &read::HIBERNATE_IDLE, ac, v)?;
        }
        Ok(())
    }

    pub fn set(change: &PowerSet) -> Result<Value, (ErrorCode, String)> {
        if change.scheme.is_some() {
            refuse_unsupported("scheme", "power_set")?;
        }
        if change.ac.is_some() || change.dc.is_some() {
            refuse_unsupported("timers", "power_set")?;
        }
        let wants_hibernate_timer = [change.ac, change.dc]
            .iter()
            .flatten()
            .any(|t| t.hibernate_after_sleep_s.is_some());
        if wants_hibernate_timer {
            refuse_unsupported("hibernate_after_sleep", "power_set")?;
        }

        if let Some(n) = change.scheme {
            let guid = GUID::from_u128(n);
            if !read::schemes().contains(&guid) {
                return Err(bad(
                    "power_set: scheme is not one of this host's power schemes",
                ));
            }
            // SAFETY: the GUID outlives the call.
            check(
                unsafe { PowerSetActiveScheme(None, Some(&guid)) },
                "activating the scheme",
            )?;
        }
        let active = read::active_scheme().ok_or_else(|| {
            (
                ErrorCode::ExecFailed,
                "power_set: no active power scheme".to_string(),
            )
        })?;
        if let Some(ac) = change.ac {
            apply_timers(&active, ac, true)?;
        }
        if let Some(dc) = change.dc {
            apply_timers(&active, dc, false)?;
        }
        // Values written to the active scheme take effect only once it is set active again.
        // SAFETY: the GUID outlives the call.
        check(
            unsafe { PowerSetActiveScheme(None, Some(&active)) },
            "applying the scheme",
        )?;
        Ok(answer())
    }

    fn powercfg_hibernate(on: bool) -> Result<(), (ErrorCode, String)> {
        let out = std::process::Command::new("powercfg")
            .args(["/hibernate", if on { "on" } else { "off" }])
            .output()
            .map_err(|e| (ErrorCode::ExecFailed, format!("powercfg: {e}")))?;
        if out.status.success() {
            Ok(())
        } else {
            Err((
                ErrorCode::ExecFailed,
                format!(
                    "powercfg /hibernate failed: {}",
                    String::from_utf8_lossy(&out.stdout).trim()
                ),
            ))
        }
    }

    fn set_fast_startup(on: bool) -> Result<(), (ErrorCode, String)> {
        let key = read::wide(read::SESSION_POWER_KEY);
        let name = read::wide(read::HIBERBOOT_VALUE);
        let data: u32 = on.into();
        // SAFETY: `data` is a DWORD and the size says so.
        let rc = unsafe {
            RegSetKeyValueW(
                HKEY_LOCAL_MACHINE,
                PCWSTR(key.as_ptr()),
                PCWSTR(name.as_ptr()),
                REG_DWORD.0,
                Some((&data as *const u32).cast()),
                std::mem::size_of::<u32>() as u32,
            )
        };
        check(rc, "setting fast startup")
    }

    pub fn features_set(change: PowerFeatures) -> Result<Value, (ErrorCode, String)> {
        if let Some(on) = change.hibernate {
            let caps = read::capabilities().unwrap_or_default();
            if !caps.SystemS4 {
                return Err((
                    ErrorCode::Unsupported,
                    "power_features_set: this host's firmware cannot hibernate (no_s4)".into(),
                ));
            }
            powercfg_hibernate(on)?;
        }
        if let Some(on) = change.fast_startup {
            let hibernate_enabled = read::capabilities()
                .map(|c| c.HiberFilePresent)
                .unwrap_or(false);
            if on && !hibernate_enabled {
                return Err(bad(
                    "power_features_set: fast_startup needs hibernation enabled",
                ));
            }
            set_fast_startup(on)?;
        }
        Ok(answer())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(serde::Deserialize)]
    struct Vectors {
        timer_max_s: u64,
        sleep_floor_s: u64,
        cases: Vec<Case>,
    }
    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        args: Value,
        verdict: String,
    }

    /// The shared decision vectors: the dashboard is tested against the same file.
    #[test]
    fn power_set_matches_the_shared_vectors() {
        let v: Vectors = serde_json::from_str(include_str!(
            "../../../docs/fixtures/vectors/power_set_args.json"
        ))
        .unwrap();
        assert_eq!(v.timer_max_s, TIMER_MAX_S);
        assert_eq!(v.sleep_floor_s, SLEEP_FLOOR_S);
        for case in v.cases {
            let got = match validate_set(&case.args) {
                Ok(_) => "ok",
                Err((ErrorCode::Blocked, _)) => "blocked",
                Err((ErrorCode::BadArgs, _)) => "bad_args",
                Err((other, msg)) => panic!("{}: unexpected {other:?}: {msg}", case.name),
            };
            assert_eq!(got, case.verdict, "{}", case.name);
        }
    }

    #[test]
    fn features_take_two_booleans() {
        assert_eq!(
            validate_features(&json!({ "hibernate": false })).unwrap(),
            PowerFeatures {
                hibernate: Some(false),
                fast_startup: None
            }
        );
        assert!(validate_features(&json!({})).is_err());
        assert!(validate_features(&json!({ "hibernate": "off" })).is_err());
        assert!(validate_features(&json!({ "standby": true })).is_err());
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn off_windows_both_tools_are_unsupported() {
        let set = super::set(json!({ "ac": { "sleep_s": 1800 } }))
            .await
            .unwrap_err();
        assert!(matches!(set.0, ErrorCode::Unsupported));
        let features = super::features_set(json!({ "hibernate": true }))
            .await
            .unwrap_err();
        assert!(matches!(features.0, ErrorCode::Unsupported));
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn a_bad_call_is_refused_before_the_platform_check() {
        let err = super::set(json!({ "ac": { "sleep_s": 60 } }))
            .await
            .unwrap_err();
        assert!(matches!(err.0, ErrorCode::Blocked));
    }
}
