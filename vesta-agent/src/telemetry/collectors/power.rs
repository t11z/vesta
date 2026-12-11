//! `power` section — how the host's power plan puts it to sleep.
//!
//! Read through the power-management API (`powrprof`) on Windows, never by parsing
//! `powercfg` output, whose labels are localized. Off Windows the section is the
//! standard `n/a on this platform` stub. It is also what `power_set` and
//! `power_features_set` answer with, read back after their change
//! (`handlers::power`), so the dashboard and the tools can never describe the host
//! differently.
//!
//! The pure helpers are used by the Windows reader and the tests; elsewhere only
//! the stub runs.
#![allow(dead_code)]

use serde_json::{json, Map, Value};

use crate::protocol::Status;
use crate::telemetry::Section;

/// How many schemes the section lists before it stops; a host has three or four.
pub const MAX_SCHEMES: usize = 16;

/// The verbs `unsupported` may name (see docs/protocol.md § Power section).
pub const VERBS: [&str; 5] = [
    "scheme",
    "timers",
    "hibernate_after_sleep",
    "hibernate",
    "fast_startup",
];

/// The three timers of one power source, in seconds; `0` means never.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Timers {
    pub display_off_s: u32,
    pub sleep_s: u32,
    /// Counts from entering sleep, not from the last input (`HIBERNATEIDLE`).
    pub hibernate_after_sleep_s: u32,
}

impl Timers {
    pub fn to_json(self) -> Value {
        json!({
            "display_off_s": self.display_off_s,
            "sleep_s": self.sleep_s,
            "hibernate_after_sleep_s": self.hibernate_after_sleep_s,
        })
    }
}

/// `90 min`, `1 h`, `1 h 30 min`, `45 s`.
pub fn duration_words(seconds: u32) -> String {
    if seconds < 60 {
        return format!("{seconds} s");
    }
    let minutes = seconds / 60;
    let (h, m) = (minutes / 60, minutes % 60);
    match (h, m) {
        (0, m) => format!("{m} min"),
        (h, 0) => format!("{h} h"),
        (h, m) => format!("{h} h {m} min"),
    }
}

/// The section's one-line summary for the mains timers.
///
/// `hibernate` is the hibernate timer's phrase only when it applies: on a Modern
/// Standby host, or with hibernation off, Windows does not use the timer.
pub fn summary(scheme: &str, ac: Timers, hibernate_timer_applies: bool) -> String {
    let sleep = if ac.sleep_s == 0 {
        "never sleeps".to_string()
    } else {
        format!("sleep after {}", duration_words(ac.sleep_s))
    };
    let hibernate = if !hibernate_timer_applies || ac.sleep_s == 0 {
        String::new()
    } else if ac.hibernate_after_sleep_s == 0 {
        ", no hibernation".to_string()
    } else {
        format!(
            ", hibernate {} into sleep",
            duration_words(ac.hibernate_after_sleep_s)
        )
    };
    format!("{scheme} · plugged in: {sleep}{hibernate}")
}

/// The `unsupported` map for what the host offers.
pub fn unsupported_map(
    modern_standby: bool,
    can_hibernate: bool,
    hibernate_enabled: bool,
    managed_by_policy: bool,
) -> Map<String, Value> {
    let mut map = Map::new();
    if managed_by_policy {
        for verb in ["scheme", "timers", "hibernate_after_sleep"] {
            map.insert(verb.into(), json!("managed_by_policy"));
        }
    } else if modern_standby {
        map.insert("hibernate_after_sleep".into(), json!("modern_standby"));
    }
    if !can_hibernate {
        map.insert("hibernate".into(), json!("no_s4"));
        map.insert("fast_startup".into(), json!("no_s4"));
        map.entry("hibernate_after_sleep")
            .or_insert_with(|| json!("no_s4"));
    } else if !hibernate_enabled {
        map.insert("fast_startup".into(), json!("requires_hibernate"));
    }
    map
}

/// The stub every OS without an implementation reports.
pub fn platform_stub() -> Section {
    let unsupported: Map<String, Value> = VERBS
        .iter()
        .map(|v| (v.to_string(), json!("platform")))
        .collect();
    Section::with_fields(
        Status::Ok,
        "n/a on this platform",
        json!({
            "schemes": [],
            "capabilities": { "s3": false, "modern_standby": false, "hibernate": false, "battery": false },
            "hibernate_enabled": false,
            "fast_startup": false,
            "unsupported": unsupported,
        }),
    )
}

/// Collect the `power` section.
pub fn collect() -> Section {
    #[cfg(windows)]
    {
        windows_impl::collect()
    }
    #[cfg(not(windows))]
    {
        platform_stub()
    }
}

/// Lowercase, brace-less GUID text from its four fields (`381b4222-f694-…`).
pub fn guid_text(data1: u32, data2: u16, data3: u16, data4: [u8; 8]) -> String {
    format!(
        "{data1:08x}-{data2:04x}-{data3:04x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        data4[0], data4[1], data4[2], data4[3], data4[4], data4[5], data4[6], data4[7]
    )
}

/// Parse `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` (either case, no braces) into a u128.
pub fn parse_guid(text: &str) -> Option<u128> {
    let parts: Vec<&str> = text.split('-').collect();
    let lens = [8, 4, 4, 4, 12];
    if parts.len() != 5 || parts.iter().zip(lens).any(|(p, n)| p.len() != n) {
        return None;
    }
    let hex: String = parts.concat();
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    u128::from_str_radix(&hex, 16).ok()
}

#[cfg(windows)]
pub mod windows_impl {
    use super::*;
    use windows::core::{GUID, PCWSTR};
    use windows::Win32::Foundation::{LocalFree, ERROR_SUCCESS, HLOCAL};
    use windows::Win32::System::Power::{
        GetPwrCapabilities, PowerEnumerate, PowerGetActiveScheme, PowerReadACValueIndex,
        PowerReadDCValueIndex, PowerReadFriendlyName, ACCESS_SCHEME, SYSTEM_POWER_CAPABILITIES,
    };
    use windows::Win32::System::Registry::{
        RegCloseKey, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
        RRF_RT_REG_DWORD,
    };

    pub const VIDEO_SUBGROUP: GUID = GUID::from_u128(0x7516b95f_f776_4464_8c53_06167f40cc99);
    pub const VIDEO_IDLE: GUID = GUID::from_u128(0x3c0bc021_c8a8_4e07_a973_6b14cbcb2b7e);
    pub const SLEEP_SUBGROUP: GUID = GUID::from_u128(0x238c9fa8_0aad_41ed_83f4_97be242c8f20);
    pub const STANDBY_IDLE: GUID = GUID::from_u128(0x29f6c1db_86da_48c5_9fdb_f2b67b1f44da);
    pub const HIBERNATE_IDLE: GUID = GUID::from_u128(0x9d7815a6_7ee4_497e_8888_515a05f02364);

    /// Where Windows keeps fast startup, and where Group Policy writes power settings.
    pub const SESSION_POWER_KEY: &str = r"SYSTEM\CurrentControlSet\Control\Session Manager\Power";
    pub const HIBERBOOT_VALUE: &str = "HiberbootEnabled";
    const POLICY_KEY: &str = r"SOFTWARE\Policies\Microsoft\Power\PowerSettings";

    pub fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn guid_string(g: &GUID) -> String {
        guid_text(g.data1, g.data2, g.data3, g.data4)
    }

    pub fn active_scheme() -> Option<GUID> {
        let mut ptr: *mut GUID = std::ptr::null_mut();
        // SAFETY: the API allocates the GUID and hands it back; we copy it and free it.
        unsafe {
            if PowerGetActiveScheme(None, &mut ptr) != ERROR_SUCCESS || ptr.is_null() {
                return None;
            }
            let guid = *ptr;
            let _ = LocalFree(Some(HLOCAL(ptr.cast())));
            Some(guid)
        }
    }

    fn friendly_name(scheme: &GUID) -> String {
        let mut size: u32 = 0;
        // SAFETY: first call sizes the buffer, second fills it; both bounded by `size`.
        unsafe {
            if PowerReadFriendlyName(None, Some(scheme), None, None, None, &mut size)
                != ERROR_SUCCESS
                || size < 2
            {
                return guid_string(scheme);
            }
            let mut buf = vec![0u8; size as usize];
            if PowerReadFriendlyName(
                None,
                Some(scheme),
                None,
                None,
                Some(buf.as_mut_ptr()),
                &mut size,
            ) != ERROR_SUCCESS
            {
                return guid_string(scheme);
            }
            let wide: Vec<u16> = buf
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&c| u16::from_le_bytes(c))
                .take_while(|&c| c != 0)
                .collect();
            String::from_utf16_lossy(&wide)
        }
    }

    pub fn schemes() -> Vec<GUID> {
        let mut out = Vec::new();
        for index in 0..MAX_SCHEMES as u32 {
            let mut guid = GUID::zeroed();
            let mut size = std::mem::size_of::<GUID>() as u32;
            // SAFETY: the buffer is one GUID, and `size` says so.
            let rc = unsafe {
                PowerEnumerate(
                    None,
                    None,
                    None,
                    ACCESS_SCHEME,
                    index,
                    Some((&mut guid as *mut GUID).cast()),
                    &mut size,
                )
            };
            if rc != ERROR_SUCCESS {
                break;
            }
            out.push(guid);
        }
        out
    }

    fn read(scheme: &GUID, subgroup: &GUID, setting: &GUID, ac: bool) -> u32 {
        let mut value: u32 = 0;
        // SAFETY: plain out-parameter.
        unsafe {
            if ac {
                let _ = PowerReadACValueIndex(
                    None,
                    Some(scheme),
                    Some(subgroup),
                    Some(setting),
                    &mut value,
                );
            } else {
                let _ = PowerReadDCValueIndex(
                    None,
                    Some(scheme),
                    Some(subgroup),
                    Some(setting),
                    &mut value,
                );
            }
        }
        value
    }

    pub fn timers(scheme: &GUID, ac: bool) -> Timers {
        Timers {
            display_off_s: read(scheme, &VIDEO_SUBGROUP, &VIDEO_IDLE, ac),
            sleep_s: read(scheme, &SLEEP_SUBGROUP, &STANDBY_IDLE, ac),
            hibernate_after_sleep_s: read(scheme, &SLEEP_SUBGROUP, &HIBERNATE_IDLE, ac),
        }
    }

    pub fn capabilities() -> Option<SYSTEM_POWER_CAPABILITIES> {
        let mut caps = SYSTEM_POWER_CAPABILITIES::default();
        // SAFETY: plain out-parameter.
        let ok = unsafe { GetPwrCapabilities(&mut caps) };
        ok.then_some(caps)
    }

    pub fn read_hklm_dword(key: &str, value: &str) -> Option<u32> {
        let (key, value) = (wide(key), wide(value));
        let mut data: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: `data` is a DWORD and `size` says so.
        let rc = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                PCWSTR(key.as_ptr()),
                PCWSTR(value.as_ptr()),
                RRF_RT_REG_DWORD,
                None,
                Some((&mut data as *mut u32).cast()),
                Some(&mut size),
            )
        };
        (rc == ERROR_SUCCESS).then_some(data)
    }

    fn policy_managed() -> bool {
        let key = wide(POLICY_KEY);
        let mut hkey = HKEY::default();
        // SAFETY: the key is closed again if it opened.
        unsafe {
            let open = RegOpenKeyExW(
                HKEY_LOCAL_MACHINE,
                PCWSTR(key.as_ptr()),
                None,
                KEY_READ,
                &mut hkey,
            );
            if open == ERROR_SUCCESS {
                let _ = RegCloseKey(hkey);
                true
            } else {
                false
            }
        }
    }

    pub fn collect() -> Section {
        let Some(active) = active_scheme() else {
            return Section::with_fields(
                Status::Ok,
                "power plan unavailable",
                json!({ "schemes": [], "unsupported": {} }),
            );
        };
        let caps = capabilities().unwrap_or_default();
        let modern_standby = caps.AoAc;
        let battery = caps.SystemBatteriesPresent;
        let can_hibernate = caps.SystemS4;
        let hibernate_enabled = caps.HiberFilePresent;
        let fast_startup =
            hibernate_enabled && read_hklm_dword(SESSION_POWER_KEY, HIBERBOOT_VALUE) == Some(1);

        let name = friendly_name(&active);
        let ac = timers(&active, true);
        let schemes: Vec<Value> = schemes()
            .iter()
            .map(|g| json!({ "guid": guid_string(g), "name": friendly_name(g) }))
            .collect();

        let mut fields = json!({
            "scheme": { "guid": guid_string(&active), "name": name },
            "schemes": schemes,
            "ac": ac.to_json(),
            "capabilities": {
                "s3": caps.SystemS3,
                "modern_standby": modern_standby,
                "hibernate": can_hibernate,
                "battery": battery,
            },
            "hibernate_enabled": hibernate_enabled,
            "fast_startup": fast_startup,
            "unsupported": unsupported_map(modern_standby, can_hibernate, hibernate_enabled, policy_managed()),
        });
        if battery {
            fields["dc"] = timers(&active, false).to_json();
        }
        let hibernate_timer_applies = !modern_standby && hibernate_enabled;
        Section::with_fields(
            Status::Ok,
            summary(&name, ac, hibernate_timer_applies),
            fields,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn power_never_grades_the_host() {
        assert_eq!(collect().into_value()["status"], "ok");
    }

    #[cfg(not(windows))]
    #[test]
    fn the_stub_marks_every_verb_unsupported_on_this_platform() {
        let v = collect().into_value();
        assert_eq!(v["summary"], "n/a on this platform");
        assert!(v.get("ac").is_none() && v.get("dc").is_none() && v.get("scheme").is_none());
        for verb in VERBS {
            assert_eq!(v["unsupported"][verb], "platform", "{verb}");
        }
    }

    #[test]
    fn the_stub_matches_the_linux_fixture() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../docs/fixtures/telemetry_snapshot_linux.json"
        ))
        .unwrap();
        assert_eq!(platform_stub().into_value(), fixture["snapshot"]["power"]);
    }

    #[test]
    fn the_summary_reads_the_hibernate_timer_as_time_asleep() {
        let ac = Timers {
            display_off_s: 600,
            sleep_s: 1800,
            hibernate_after_sleep_s: 3600,
        };
        assert_eq!(
            summary("Balanced", ac, true),
            "Balanced · plugged in: sleep after 30 min, hibernate 1 h into sleep"
        );
        assert_eq!(
            summary("Balanced", ac, false),
            "Balanced · plugged in: sleep after 30 min"
        );
        let never = Timers { sleep_s: 0, ..ac };
        assert_eq!(
            summary("Balanced", never, true),
            "Balanced · plugged in: never sleeps"
        );
    }

    #[test]
    fn durations_read_as_words() {
        assert_eq!(duration_words(45), "45 s");
        assert_eq!(duration_words(600), "10 min");
        assert_eq!(duration_words(3600), "1 h");
        assert_eq!(duration_words(5400), "1 h 30 min");
    }

    #[test]
    fn unsupported_lists_only_what_is_not_possible() {
        assert!(unsupported_map(false, true, true, false).is_empty());
        let ms = unsupported_map(true, true, true, false);
        assert_eq!(ms["hibernate_after_sleep"], "modern_standby");
        assert_eq!(
            unsupported_map(false, true, false, false)["fast_startup"],
            "requires_hibernate"
        );
        let no_s4 = unsupported_map(false, false, false, false);
        assert_eq!(no_s4["hibernate"], "no_s4");
        assert_eq!(no_s4["fast_startup"], "no_s4");
        let gpo = unsupported_map(false, true, true, true);
        assert_eq!(gpo["timers"], "managed_by_policy");
        assert_eq!(gpo["scheme"], "managed_by_policy");
    }

    #[test]
    fn guids_round_trip_through_text() {
        let text = "381b4222-f694-41f0-9685-ff5bb260df2e";
        let n = parse_guid(text).unwrap();
        assert_eq!(n, 0x381b4222_f694_41f0_9685_ff5bb260df2e);
        let b = n.to_be_bytes();
        let data4: [u8; 8] = b[8..16].try_into().unwrap();
        assert_eq!(guid_text(0x381b4222, 0xf694, 0x41f0, data4), text);
        assert!(parse_guid("Balanced").is_none());
        assert!(parse_guid("{381b4222-f694-41f0-9685-ff5bb260df2e}").is_none());
        assert_eq!(parse_guid(&text.to_uppercase()), Some(n));
    }
}
