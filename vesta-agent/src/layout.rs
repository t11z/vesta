//! Where the agent lives on a host: service name, directories and file names (ADR-0077).
//!
//! Two layouts exist. [`CURRENT`] names everything `vesta`/`vesta-agent`; [`LEGACY`] is the
//! `kenny`/`kenny-agent` layout that agents installed before the rename use. One binary runs
//! in either: [`active`] picks the layout once per process from what is on disk, so a host
//! keeps working whichever layout it is in, and the host migration
//! ([`crate::migrate`]) can move it from one to the other.
//!
//! Only the identifiers an operator or the filesystem sees depend on the layout. Pipe
//! names, the tray mutex and the window class are always the current ones: the service and
//! the tray that talk over them are the same binary.

use std::path::PathBuf;
use std::sync::OnceLock;

/// One naming scheme for the agent's footprint on a host.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Layout {
    /// Product name: the directory name under ProgramData/ProgramFiles, `/etc`, `/var/lib`,
    /// `/var/log` and `/opt`.
    pub product: &'static str,
}

/// The layout fresh installs and migrated hosts use.
pub const CURRENT: Layout = Layout { product: "vesta" };

/// The layout of agents installed before the rename.
pub const LEGACY: Layout = Layout { product: "kenny" };

impl Layout {
    /// Default service / systemd unit name, binary stem and file-name prefix: `vesta-agent`.
    pub fn agent(&self) -> String {
        format!("{}-agent", self.product)
    }

    /// A file of the agent's own, e.g. `file("key")` is `vesta-agent.key`.
    pub fn file(&self, suffix: &str) -> String {
        format!("{}-agent.{suffix}", self.product)
    }

    /// Persisted connection config (next to the exe on Windows, in [`Self::etc_dir`] on Linux).
    pub fn config_file(&self) -> String {
        self.file("config.json")
    }

    /// Value name of the tray's logon autostart entry under `HKLM\...\Run`.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn tray_run_value(&self) -> String {
        format!("{}-agent-tray", self.product)
    }

    /// The installed binary's file name.
    pub fn exe_name(&self) -> String {
        if cfg!(windows) {
            format!("{}.exe", self.agent())
        } else {
            self.agent()
        }
    }

    /// Update-stable state directory: keys, pins, control file, policies.
    #[cfg(windows)]
    pub fn state_dir(&self) -> PathBuf {
        let base = std::env::var_os("ProgramData").unwrap_or_else(|| r"C:\ProgramData".into());
        PathBuf::from(base).join(self.product)
    }

    /// Update-stable state directory: keys, pins, control file, policies.
    #[cfg(not(windows))]
    pub fn state_dir(&self) -> PathBuf {
        PathBuf::from("/var/lib").join(self.product)
    }

    /// Directory holding the installed binary.
    #[cfg(windows)]
    pub fn install_dir(&self) -> PathBuf {
        let base = std::env::var_os("ProgramFiles")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
        base.join(self.product)
    }

    /// Directory holding the installed binary.
    #[cfg(not(windows))]
    pub fn install_dir(&self) -> PathBuf {
        PathBuf::from("/opt").join(self.product)
    }

    /// Connection config directory (Linux).
    #[cfg(not(windows))]
    pub fn etc_dir(&self) -> PathBuf {
        PathBuf::from("/etc").join(self.product)
    }

    /// Rolling-log directory.
    #[cfg(windows)]
    pub fn log_dir(&self) -> PathBuf {
        self.state_dir().join("logs")
    }

    /// Rolling-log directory.
    #[cfg(not(windows))]
    pub fn log_dir(&self) -> PathBuf {
        PathBuf::from("/var/log").join(self.product)
    }

    /// Whether this layout is installed on the host: its state or config directory exists.
    fn present(&self) -> bool {
        #[cfg(windows)]
        {
            self.state_dir().is_dir()
        }
        #[cfg(not(windows))]
        {
            self.state_dir().is_dir() || self.etc_dir().is_dir()
        }
    }
}

/// Pick the layout from which ones are present. The current layout wins whenever it
/// exists, so a host mid-migration and a migrated host both run in it; only a host that has
/// nothing but the legacy layout runs in the legacy one.
pub fn detect(current_present: bool, legacy_present: bool) -> Layout {
    if !current_present && legacy_present {
        LEGACY
    } else {
        CURRENT
    }
}

static ACTIVE: OnceLock<Layout> = OnceLock::new();

/// The layout this process runs in, decided on first use and fixed for the process's life.
pub fn active() -> Layout {
    *ACTIVE.get_or_init(|| detect(CURRENT.present(), LEGACY.present()))
}

/// Map an agent file name from one layout to another (`kenny-agent.key` →
/// `vesta-agent.key`). Names without the source prefix are returned unchanged.
pub fn map_file_name(name: &str, from: Layout, to: Layout) -> String {
    let prefix = from.agent();
    match name.strip_prefix(&prefix) {
        Some(rest) if rest.is_empty() || rest.starts_with('.') => format!("{}{rest}", to.agent()),
        _ => name.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_wins_whenever_present() {
        assert_eq!(detect(true, true), CURRENT);
        assert_eq!(detect(true, false), CURRENT);
    }

    #[test]
    fn legacy_only_when_alone() {
        assert_eq!(detect(false, true), LEGACY);
    }

    #[test]
    fn fresh_host_gets_current() {
        assert_eq!(detect(false, false), CURRENT);
    }

    #[test]
    fn names_follow_the_product() {
        assert_eq!(CURRENT.agent(), "vesta-agent");
        assert_eq!(LEGACY.agent(), "kenny-agent");
        assert_eq!(CURRENT.file("key"), "vesta-agent.key");
        assert_eq!(LEGACY.config_file(), "kenny-agent.config.json");
        assert_eq!(CURRENT.tray_run_value(), "vesta-agent-tray");
    }

    #[test]
    fn map_file_name_renames_agent_files_only() {
        assert_eq!(
            map_file_name("kenny-agent.key", LEGACY, CURRENT),
            "vesta-agent.key"
        );
        assert_eq!(
            map_file_name("kenny-agent.mldsa65.key", LEGACY, CURRENT),
            "vesta-agent.mldsa65.key"
        );
        assert_eq!(map_file_name("kenny-agent", LEGACY, CURRENT), "vesta-agent");
        assert_eq!(
            map_file_name("kenny-agent.exe", LEGACY, CURRENT),
            "vesta-agent.exe"
        );
        assert_eq!(
            map_file_name("kenny-agent-tray", LEGACY, CURRENT),
            "kenny-agent-tray"
        );
        assert_eq!(map_file_name("other.json", LEGACY, CURRENT), "other.json");
        assert_eq!(
            map_file_name("vesta-agent.key", CURRENT, LEGACY),
            "kenny-agent.key"
        );
    }
}
