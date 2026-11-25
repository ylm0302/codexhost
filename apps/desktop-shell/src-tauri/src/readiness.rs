use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use codexhost_platform::process_snapshot;
use serde::{Deserialize, Serialize};

const SHELL_READY: &str = "desktop-shell-ready.json";

#[derive(Serialize, Deserialize, PartialEq, Eq)]
struct ShellRecord {
    pid: u32,
    started_at_micros: u64,
    executable: PathBuf,
    version: String,
}

pub(crate) struct ShellReady {
    path: PathBuf,
    owner: ShellRecord,
}

impl ShellReady {
    pub fn publish(data_dir: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        let process = process_snapshot(std::process::id())?;
        Self::write(
            data_dir,
            ShellRecord {
                pid: process.id,
                started_at_micros: process.started_at_micros,
                executable: process.executable,
                version: env!("CARGO_PKG_VERSION").into(),
            },
        )
    }

    fn write(data_dir: &Path, owner: ShellRecord) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(data_dir)?;
        let path = data_dir.join(SHELL_READY);
        let mut file = tempfile::NamedTempFile::new_in(data_dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.as_file()
                .set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        serde_json::to_writer(&mut file, &owner)?;
        writeln!(file)?;
        file.as_file().sync_all()?;
        file.persist(&path)?;
        Ok(Self { path, owner })
    }

    pub fn remove_if_owned(&self) {
        if fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<ShellRecord>(&bytes).ok())
            .is_some_and(|record| record == self.owner)
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}

impl Drop for ShellReady {
    fn drop(&mut self) {
        self.remove_if_owned();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publishes_private_shell_record_and_only_removes_its_owner() {
        let dir = tempfile::tempdir().unwrap();
        let first = ShellReady::publish(dir.path()).unwrap();
        let bytes = fs::read(&first.path).unwrap();
        let record: ShellRecord = serde_json::from_slice(&bytes).unwrap();
        assert!(record.executable.is_absolute());
        assert_eq!(record.version, env!("CARGO_PKG_VERSION"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&first.path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let second = ShellReady::write(
            dir.path(),
            ShellRecord {
                started_at_micros: record.started_at_micros + 1,
                ..record
            },
        )
        .unwrap();
        drop(first);
        assert!(second.path.is_file());
        drop(second);
        assert!(!dir.path().join(SHELL_READY).exists());
    }
}
