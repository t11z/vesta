//! Host migration from the legacy `kenny` layout to the current `vesta` layout (ADR-0077).
//!
//! A host installed before the rename runs the `kenny-agent` service from the legacy
//! directories. When a self-update puts this binary there, the legacy service starts it
//! and [`run_service_start`] moves the host:
//!
//! 1. copy state and config into the current layout (file names mapped
//!    `kenny-agent.*` → `vesta-agent.*`) and the binary into the current install directory;
//! 2. write a [`Record`] with status `pending` and a deadline into the new state directory;
//! 3. register the `vesta-agent` service, stop the legacy one from starting on its own, and
//!    move the tray's logon autostart;
//! 4. launch the watchdog (`migrate-watch`) and start the new service, then exit without
//!    opening a tunnel.
//!
//! The new service confirms the move the first time the server accepts its session (the
//! first `policy` frame, [`session_accepted`]) and then removes the legacy service and
//! directories. If no confirmation arrives before the deadline, the watchdog removes
//! everything the migration created, leaves a [`Failed`] marker in the legacy state
//! directory and starts the legacy service again, which keeps running in the legacy layout.
//! A marker blocks another attempt until a different agent version runs or a day passes.
//!
//! Only the default legacy service migrates; an agent installed under a custom service
//! name keeps the legacy layout. `VESTA_HOST_MIGRATION=off` disables the migration.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tracing::{info, warn};

use crate::layout::{self, Layout, CURRENT, LEGACY};

/// The migration record, in the current state directory.
pub const RECORD_FILE: &str = "migration.json";

/// The marker a rolled-back migration leaves in the legacy state directory.
pub const FAILED_FILE: &str = "migration-failed.json";

/// Seconds the new service has to be accepted by the server before the migration rolls back.
pub const DEADLINE_ENV: &str = "VESTA_MIGRATION_DEADLINE_SECS";

/// Default for [`DEADLINE_ENV`].
pub const DEFAULT_DEADLINE: Duration = Duration::from_secs(600);

/// `off` disables the migration on this host.
pub const SWITCH_ENV: &str = "VESTA_HOST_MIGRATION";

/// How long a [`Failed`] marker blocks another attempt by the same agent version.
pub const RETRY_AFTER: Duration = Duration::from_secs(24 * 3600);

/// Holds the process id of the running watchdog, in the current state directory.
pub const WATCHDOG_FILE: &str = "migration-watch.pid";

/// How often the watchdog looks at the record.
const WATCH_INTERVAL: Duration = Duration::from_secs(5);

/// Where a migration stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// The new service runs (or is about to); the legacy one is still installed.
    Pending,
    /// The server accepted the new service; the legacy footprint is being removed.
    Confirmed,
    /// The legacy footprint is gone.
    Done,
}

/// Progress of one migration, shared by the legacy service, the watchdog and the new service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Record {
    pub status: Status,
    /// Unix seconds after which the watchdog rolls back a `pending` migration.
    pub deadline_unix: u64,
    /// The legacy service name.
    pub legacy_service: String,
    /// The binary the legacy service ran.
    pub legacy_exe: PathBuf,
    /// Agent version that performed the migration.
    pub version: String,
}

/// Left in the legacy state directory when a migration rolled back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Failed {
    pub version: String,
    pub at_unix: u64,
    pub reason: String,
}

/// What `run-service` does after [`run_service_start`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Start {
    /// Run the tunnel as usual.
    Continue,
    /// The host was handed to the new service: exit without opening a tunnel.
    HandedOver,
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Whether a migration may run, given the marker a previous attempt left (if any).
pub fn may_attempt(failed: Option<&Failed>, version: &str, now: u64) -> bool {
    match failed {
        None => true,
        Some(f) => f.version != version || now.saturating_sub(f.at_unix) >= RETRY_AFTER.as_secs(),
    }
}

/// Whether the migration is switched on, from the value of [`SWITCH_ENV`].
pub fn switched_on(value: Option<&str>) -> bool {
    !value.is_some_and(|v| v.trim().eq_ignore_ascii_case("off"))
}

/// The deadline from the value of [`DEADLINE_ENV`]; falls back to [`DEFAULT_DEADLINE`].
pub fn deadline_from(value: Option<&str>) -> Duration {
    value
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|s| *s > 0)
        .map(Duration::from_secs)
        .unwrap_or(DEFAULT_DEADLINE)
}

/// Copy the tree under `from` into `to`, renaming agent files from layout `src` to `dst`.
/// Top-level entries named in `skip` are left out. Existing files in `to` are overwritten.
pub fn copy_tree(
    from: &Path,
    to: &Path,
    src: Layout,
    dst: Layout,
    skip: &[&str],
) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if skip.contains(&name.as_str()) {
            continue;
        }
        let target = to.join(layout::map_file_name(&name, src, dst));
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_tree(&entry.path(), &target, src, dst, &[])?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

fn record_path() -> PathBuf {
    CURRENT.state_dir().join(RECORD_FILE)
}

fn failed_path() -> PathBuf {
    LEGACY.state_dir().join(FAILED_FILE)
}

/// Read the migration record, if there is one.
pub fn read_record() -> Option<Record> {
    let bytes = std::fs::read(record_path()).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write_record(record: &Record) -> std::io::Result<()> {
    write_json(&record_path(), record)
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> std::io::Result<()> {
    let bytes = serde_json::to_vec_pretty(value).map_err(std::io::Error::other)?;
    // Per-process temp name: the legacy service, the new service and the watchdog may
    // write at the same time, and a shared temp file interleaves their writes.
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)
}

fn read_failed() -> Option<Failed> {
    let bytes = std::fs::read(failed_path()).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Remove a directory tree, retrying briefly: a process that just exited may still hold a
/// handle on Windows. Missing directories are fine.
fn remove_tree(dir: &Path) {
    for attempt in 0..10 {
        match std::fs::remove_dir_all(dir) {
            Ok(()) => return,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(e) if attempt == 9 => {
                warn!(dir = %dir.display(), error = %e, "could not remove directory");
            }
            Err(_) => std::thread::sleep(Duration::from_millis(500)),
        }
    }
}

/// Called by `run-service` right after it starts, with the name it runs under.
///
/// In the legacy layout, under the default legacy service, this performs the migration.
/// In the current layout it makes sure a pending migration has a watchdog (the original
/// one does not survive a reboot).
pub fn run_service_start(service_name: &str) -> Start {
    if layout::active() == CURRENT {
        if let Some(record) = read_record() {
            if record.status == Status::Pending {
                ensure_watchdog(&record);
            }
        }
        return Start::Continue;
    }
    if !service_name.eq_ignore_ascii_case(&LEGACY.agent()) {
        info!(
            service = service_name,
            "custom service name; keeping the legacy layout"
        );
        return Start::Continue;
    }
    if !switched_on(std::env::var(SWITCH_ENV).ok().as_deref()) {
        info!("host migration switched off ({SWITCH_ENV}=off)");
        return Start::Continue;
    }
    let version = crate::BUILD_VERSION;
    if !may_attempt(read_failed().as_ref(), version, now_unix()) {
        info!("a recent host migration rolled back; staying in the legacy layout");
        return Start::Continue;
    }
    let deadline = deadline_from(std::env::var(DEADLINE_ENV).ok().as_deref());
    info!(
        deadline_secs = deadline.as_secs(),
        "moving this host to the vesta layout"
    );
    match platform::migrate(service_name, deadline) {
        Ok(()) => {
            info!("handed over to the vesta-agent service");
            Start::HandedOver
        }
        Err(e) => {
            warn!(error = %format!("{e:#}"), "host migration failed; undoing it");
            platform::undo_partial();
            let _ = write_json(
                &failed_path(),
                &Failed {
                    version: version.to_string(),
                    at_unix: now_unix(),
                    reason: format!("{e:#}"),
                },
            );
            Start::Continue
        }
    }
}

/// Called once the server has accepted a session. Confirms a pending migration and removes
/// the legacy footprint on a background thread.
pub fn session_accepted() {
    use std::sync::atomic::{AtomicBool, Ordering};
    static DONE: AtomicBool = AtomicBool::new(false);
    if layout::active() != CURRENT || DONE.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(mut record) = read_record() else {
        return;
    };
    if record.status == Status::Done {
        return;
    }
    std::thread::spawn(move || {
        if record.status == Status::Pending {
            record.status = Status::Confirmed;
            if let Err(e) = write_record(&record) {
                warn!(error = %e, "could not confirm the host migration");
                return;
            }
            info!("server accepted the vesta-agent service; host migration confirmed");
        }
        platform::remove_legacy(&record);
        record.status = Status::Done;
        if let Err(e) = write_record(&record) {
            warn!(error = %e, "could not record the finished host migration");
        } else {
            info!("removed the legacy kenny-agent service and directories");
        }
    });
}

fn watchdog_path() -> PathBuf {
    CURRENT.state_dir().join(WATCHDOG_FILE)
}

fn running_watchdog() -> Option<u32> {
    let pid = std::fs::read_to_string(watchdog_path())
        .ok()?
        .trim()
        .parse()
        .ok()?;
    process_alive(pid).then_some(pid)
}

/// Become the only watchdog: create the pid file exclusively, or take over a stale one.
/// Returns false when another watchdog is alive.
fn claim_watchdog() -> std::io::Result<bool> {
    use std::io::Write as _;
    let path = watchdog_path();
    for _ in 0..2 {
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut f) => {
                write!(f, "{}", std::process::id())?;
                return Ok(true);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if running_watchdog().is_some() {
                    return Ok(false);
                }
                let _ = std::fs::remove_file(&path);
            }
            Err(e) => return Err(e),
        }
    }
    Ok(false)
}

fn ensure_watchdog(_record: &Record) {
    if running_watchdog().is_some() {
        return;
    }
    if let Err(e) = platform::spawn_watchdog() {
        warn!(error = %format!("{e:#}"), "could not start the host-migration watchdog");
    }
}

fn process_alive(pid: u32) -> bool {
    let mut sys = sysinfo::System::new();
    let pid = sysinfo::Pid::from_u32(pid);
    sys.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
    sys.process(pid).is_some()
}

/// The `migrate-watch` helper: roll back a pending migration that is not confirmed in time.
pub fn watch() -> anyhow::Result<()> {
    if read_record().is_none() || !claim_watchdog()? {
        return Ok(());
    }
    loop {
        let Some(record) = read_record() else {
            return Ok(());
        };
        if record.status != Status::Pending {
            return Ok(());
        }
        if now_unix() >= record.deadline_unix {
            warn!("the vesta-agent service was not accepted in time; rolling back");
            platform::rollback(&record);
            let _ = write_json(
                &failed_path(),
                &Failed {
                    version: record.version.clone(),
                    at_unix: now_unix(),
                    reason: "the new service was not accepted by the server before the deadline"
                        .to_string(),
                },
            );
            platform::restart_legacy(&record);
            return Ok(());
        }
        std::thread::sleep(WATCH_INTERVAL);
    }
}

fn new_record(service_name: &str, deadline: Duration) -> anyhow::Result<Record> {
    Ok(Record {
        status: Status::Pending,
        deadline_unix: now_unix() + deadline.as_secs(),
        legacy_service: service_name.to_string(),
        legacy_exe: std::env::current_exe()?,
        version: crate::BUILD_VERSION.to_string(),
    })
}

#[cfg(windows)]
mod platform {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use std::time::Duration;

    use anyhow::Context as _;
    use tracing::{info, warn};
    use windows_service::service::{ServiceAccess, ServiceState};
    use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

    use super::{
        copy_tree, new_record, remove_tree, write_record, Record, FAILED_FILE, RECORD_FILE,
    };
    use crate::layout::{CURRENT, LEGACY};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const DETACHED_PROCESS: u32 = 0x0000_0008;

    fn sc(args: &[&str]) -> anyhow::Result<()> {
        let out = Command::new("sc.exe")
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .context("running sc.exe")?;
        if !out.status.success() {
            anyhow::bail!(
                "sc.exe {} failed: {}",
                args.join(" "),
                String::from_utf8_lossy(&out.stdout).trim()
            );
        }
        Ok(())
    }

    fn current_exe_path() -> std::path::PathBuf {
        CURRENT.install_dir().join(CURRENT.exe_name())
    }

    pub fn migrate(service_name: &str, deadline: Duration) -> anyhow::Result<()> {
        let record = new_record(service_name, deadline)?;
        let legacy_dir = record
            .legacy_exe
            .parent()
            .context("legacy exe has no parent directory")?
            .to_path_buf();

        // State: grant the tray's write access on the new directory first, so the keys
        // copied into it can be locked down again afterwards.
        let state = CURRENT.state_dir();
        crate::service::grant_state_dir(&state).context("preparing the vesta state directory")?;
        copy_tree(
            &LEGACY.state_dir(),
            &state,
            LEGACY,
            CURRENT,
            &["logs", FAILED_FILE],
        )
        .context("copying the state directory")?;
        crate::keys::lock_down_key_files_in(&state);

        // Binary and connection config.
        let install = CURRENT.install_dir();
        std::fs::create_dir_all(&install).context("creating the vesta install directory")?;
        let exe = current_exe_path();
        std::fs::copy(&record.legacy_exe, &exe).context("copying the agent binary")?;
        std::fs::copy(
            legacy_dir.join(LEGACY.config_file()),
            install.join(CURRENT.config_file()),
        )
        .context("copying the service config")?;

        write_record(&record).context("writing the migration record")?;

        crate::service::create_agent_service(&CURRENT.agent(), &exe, false)
            .context("registering the vesta-agent service")?;
        sc(&["config", service_name, "start=", "demand"])?;

        crate::service::remove_tray_autostart_for(LEGACY);
        if let Err(e) = crate::service::register_tray_autostart(CURRENT, &exe) {
            warn!(error = %e, "could not move the tray autostart");
        }
        crate::handlers::agent_update::terminate_processes_running(&record.legacy_exe);

        spawn_watchdog().context("starting the migration watchdog")?;
        sc(&["start", &CURRENT.agent()])?;
        Ok(())
    }

    /// Launch `migrate-watch` from a copy outside both install directories, so it can
    /// delete either of them.
    pub fn spawn_watchdog() -> anyhow::Result<()> {
        let helper = std::env::temp_dir().join(format!(
            "{}-migrate-watch-{}.exe",
            CURRENT.agent(),
            std::process::id()
        ));
        std::fs::copy(current_exe_path(), &helper).context("copying the watchdog binary")?;
        Command::new(&helper)
            .arg("migrate-watch")
            .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
            .spawn()
            .context("spawning migrate-watch")?;
        Ok(())
    }

    fn delete_service(name: &str) {
        let Ok(manager) =
            ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)
        else {
            return;
        };
        let Ok(service) = manager.open_service(
            name,
            ServiceAccess::QUERY_STATUS | ServiceAccess::STOP | ServiceAccess::DELETE,
        ) else {
            return;
        };
        if let Ok(status) = service.query_status() {
            if status.current_state != ServiceState::Stopped {
                let _ = service.stop();
                for _ in 0..40 {
                    std::thread::sleep(Duration::from_millis(500));
                    if service
                        .query_status()
                        .is_ok_and(|s| s.current_state == ServiceState::Stopped)
                    {
                        break;
                    }
                }
            }
        }
        if let Err(e) = service.delete() {
            warn!(service = name, error = %e, "could not delete service");
        }
    }

    fn remove_current() {
        delete_service(&CURRENT.agent());
        crate::service::remove_tray_autostart_for(CURRENT);
        crate::handlers::agent_update::terminate_processes_running(&current_exe_path());
        remove_tree(&CURRENT.install_dir());
        remove_tree(&CURRENT.state_dir());
    }

    pub fn undo_partial() {
        remove_current();
    }

    pub fn rollback(_record: &Record) {
        remove_current();
    }

    pub fn restart_legacy(record: &Record) {
        if let Err(e) = crate::service::register_tray_autostart(LEGACY, &record.legacy_exe) {
            warn!(error = %e, "could not restore the tray autostart");
        }
        if let Err(e) = sc(&["config", &record.legacy_service, "start=", "auto"]) {
            warn!(error = %e, "could not restore the legacy service's start type");
        }
        if let Err(e) = sc(&["start", &record.legacy_service]) {
            warn!(error = %e, "could not start the legacy service");
        }
    }

    pub fn remove_legacy(record: &Record) {
        delete_service(&record.legacy_service);
        crate::handlers::agent_update::terminate_processes_running(&record.legacy_exe);
        remove_tree(&LEGACY.install_dir());
        remove_tree(&LEGACY.state_dir());
        info!(record = RECORD_FILE, "legacy layout removed");
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::os::unix::fs::PermissionsExt as _;
    use std::process::Command;
    use std::time::Duration;

    use anyhow::Context as _;
    use tracing::warn;

    use super::{copy_tree, new_record, remove_tree, write_record, Record, FAILED_FILE};
    use crate::layout::{CURRENT, LEGACY};
    use crate::service::{render_unit, systemctl, unit_path, ServiceConfig};

    fn current_exe_path() -> std::path::PathBuf {
        CURRENT.install_dir().join(CURRENT.exe_name())
    }

    fn unit(name: &str) -> String {
        format!("{name}.service")
    }

    pub fn migrate(service_name: &str, deadline: Duration) -> anyhow::Result<()> {
        crate::service::require_root()?;
        let record = new_record(service_name, deadline)?;

        copy_tree(&LEGACY.etc_dir(), &CURRENT.etc_dir(), LEGACY, CURRENT, &[])
            .context("copying the config directory")?;
        if LEGACY.state_dir().is_dir() {
            copy_tree(
                &LEGACY.state_dir(),
                &CURRENT.state_dir(),
                LEGACY,
                CURRENT,
                &[FAILED_FILE],
            )
            .context("copying the state directory")?;
        } else {
            std::fs::create_dir_all(CURRENT.state_dir())?;
        }
        let _ = std::fs::create_dir_all(CURRENT.log_dir());

        let exe = current_exe_path();
        std::fs::create_dir_all(CURRENT.install_dir()).context("creating /opt/vesta")?;
        std::fs::copy(&record.legacy_exe, &exe).context("copying the agent binary")?;
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755))?;

        write_record(&record).context("writing the migration record")?;

        let cfg_path = CURRENT.etc_dir().join(CURRENT.config_file());
        let cfg: ServiceConfig = serde_json::from_slice(
            &std::fs::read(&cfg_path).with_context(|| format!("reading {}", cfg_path.display()))?,
        )
        .context("parsing the service config")?;
        let name = CURRENT.agent();
        std::fs::write(
            unit_path(&name),
            render_unit(&cfg, &exe.to_string_lossy(), &name),
        )
        .context("writing the vesta-agent unit")?;
        systemctl(&["daemon-reload"])?;
        systemctl(&["enable", &unit(&name)])?;
        systemctl(&["disable", &unit(service_name)])?;

        spawn_watchdog().context("starting the migration watchdog")?;
        systemctl(&["start", "--no-block", &unit(&name)])?;
        Ok(())
    }

    /// Run `migrate-watch` as a transient unit: a child of the legacy service would be
    /// killed with the service's cgroup when it exits.
    pub fn spawn_watchdog() -> anyhow::Result<()> {
        let status = Command::new("systemd-run")
            .arg(format!(
                "--unit={}-migrate-watch-{}",
                CURRENT.agent(),
                std::process::id()
            ))
            .arg("--collect")
            .arg("--quiet")
            .arg(current_exe_path())
            .arg("migrate-watch")
            .status()
            .context("running systemd-run")?;
        if !status.success() {
            anyhow::bail!("systemd-run failed with {status}");
        }
        Ok(())
    }

    fn remove_current() {
        let name = CURRENT.agent();
        let _ = systemctl(&["disable", "--now", &unit(&name)]);
        let _ = std::fs::remove_file(unit_path(&name));
        let _ = systemctl(&["daemon-reload"]);
        remove_tree(&CURRENT.install_dir());
        remove_tree(&CURRENT.etc_dir());
        remove_tree(&CURRENT.state_dir());
        remove_tree(&CURRENT.log_dir());
    }

    pub fn undo_partial() {
        remove_current();
    }

    pub fn rollback(_record: &Record) {
        remove_current();
    }

    pub fn restart_legacy(record: &Record) {
        let legacy = unit(&record.legacy_service);
        if let Err(e) = systemctl(&["enable", &legacy]) {
            warn!(error = %e, "could not re-enable the legacy unit");
        }
        if let Err(e) = systemctl(&["start", "--no-block", &legacy]) {
            warn!(error = %e, "could not start the legacy unit");
        }
    }

    pub fn remove_legacy(record: &Record) {
        let legacy = unit(&record.legacy_service);
        let _ = systemctl(&["disable", "--now", &legacy]);
        let _ = std::fs::remove_file(unit_path(&record.legacy_service));
        let _ = systemctl(&["daemon-reload"]);
        remove_tree(&LEGACY.install_dir());
        remove_tree(&LEGACY.etc_dir());
        remove_tree(&LEGACY.state_dir());
        remove_tree(&LEGACY.log_dir());
    }
}

#[cfg(all(not(windows), not(target_os = "linux")))]
mod platform {
    use std::time::Duration;

    use super::Record;

    pub fn migrate(_service_name: &str, _deadline: Duration) -> anyhow::Result<()> {
        anyhow::bail!("host migration is only supported on Windows and Linux")
    }
    pub fn spawn_watchdog() -> anyhow::Result<()> {
        Ok(())
    }
    pub fn undo_partial() {}
    pub fn rollback(_record: &Record) {}
    pub fn restart_legacy(_record: &Record) {}
    pub fn remove_legacy(_record: &Record) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn failed(version: &str, at: u64) -> Failed {
        Failed {
            version: version.to_string(),
            at_unix: at,
            reason: String::new(),
        }
    }

    #[test]
    fn first_attempt_is_allowed() {
        assert!(may_attempt(None, "2.9.0", 1_000));
    }

    #[test]
    fn marker_blocks_the_same_version_for_a_day() {
        let f = failed("2.9.0", 1_000);
        assert!(!may_attempt(Some(&f), "2.9.0", 1_000 + 60));
        assert!(may_attempt(
            Some(&f),
            "2.9.0",
            1_000 + RETRY_AFTER.as_secs()
        ));
    }

    #[test]
    fn another_version_retries_at_once() {
        assert!(may_attempt(Some(&failed("2.9.0", 1_000)), "2.9.1", 1_001));
    }

    #[test]
    fn switch_and_deadline_parse() {
        assert!(switched_on(None));
        assert!(switched_on(Some("on")));
        assert!(!switched_on(Some(" OFF ")));
        assert_eq!(deadline_from(None), DEFAULT_DEADLINE);
        assert_eq!(deadline_from(Some("90")), Duration::from_secs(90));
        assert_eq!(deadline_from(Some("0")), DEFAULT_DEADLINE);
        assert_eq!(deadline_from(Some("x")), DEFAULT_DEADLINE);
    }

    #[test]
    fn record_round_trips_with_snake_case_status() {
        let r = Record {
            status: Status::Pending,
            deadline_unix: 42,
            legacy_service: "kenny-agent".into(),
            legacy_exe: PathBuf::from("/opt/kenny/kenny-agent"),
            version: "2.9.0".into(),
        };
        let json = serde_json::to_string(&r).unwrap();
        assert!(json.contains("\"status\":\"pending\""), "{json}");
        assert_eq!(serde_json::from_str::<Record>(&json).unwrap(), r);
    }

    #[test]
    fn copy_tree_maps_names_and_skips() {
        let base =
            std::env::temp_dir().join(format!("vesta-migrate-test-{}", uuid::Uuid::new_v4()));
        let from = base.join("kenny");
        let to = base.join("vesta");
        std::fs::create_dir_all(from.join("logs")).unwrap();
        std::fs::create_dir_all(from.join("sub")).unwrap();
        std::fs::write(from.join("kenny-agent.key"), b"seed").unwrap();
        std::fs::write(from.join("kenny-agent.control.json"), b"{}").unwrap();
        std::fs::write(from.join(FAILED_FILE), b"{}").unwrap();
        std::fs::write(from.join("logs").join("kenny-agent.log.2026-12-06"), b"x").unwrap();
        std::fs::write(from.join("sub").join("kenny-agent.extra"), b"y").unwrap();

        copy_tree(&from, &to, LEGACY, CURRENT, &["logs", FAILED_FILE]).unwrap();

        assert_eq!(std::fs::read(to.join("vesta-agent.key")).unwrap(), b"seed");
        assert!(to.join("vesta-agent.control.json").is_file());
        assert!(to.join("sub").join("vesta-agent.extra").is_file());
        assert!(!to.join("logs").exists());
        assert!(!to.join(FAILED_FILE).exists());
        assert!(!to.join("kenny-agent.key").exists());
        std::fs::remove_dir_all(&base).ok();
    }

    /// The key files the migration copies are the files the agent then reads: the names
    /// `copy_tree` produces from the legacy names must be the current layout's names.
    #[test]
    fn mapped_key_names_are_the_names_the_agent_reads() {
        for suffix in [
            "key",
            "mldsa65.key",
            "server-mldsa65.pub",
            "control.json",
            "shell-policy.json",
            "config.json",
        ] {
            assert_eq!(
                layout::map_file_name(&LEGACY.file(suffix), LEGACY, CURRENT),
                CURRENT.file(suffix)
            );
        }
    }
}
