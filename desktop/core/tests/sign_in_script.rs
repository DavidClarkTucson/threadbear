// The sign-in script (core/src/sign_in.rs) run by zsh, as the Swift
// SignInTests run it: the login's name comes out as the words, with nothing
// in it run. Here rather than beside the code, as core/src is scanned for
// anything that starts a program (open_gate_source.rs).
#![cfg(unix)]
#![expect(
    clippy::unwrap_used,
    reason = "a test: a panic is its failure, with the line"
)]
use std::path::{Path, PathBuf};
use threadbear_core::new_login::NewLogin;
use threadbear_core::sign_in::{
    once, script, sign_in_for_a_year_script, sign_in_new_login_script, SignInAccount,
};

#[test]
fn zsh_prints_the_name_as_data() {
    let zsh = std::path::Path::new("/bin/zsh");
    if !zsh.exists() {
        return;
    }
    let dir = std::env::temp_dir().join(format!("tb-sign-in-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let title =
        "claude$(touch injected) `touch injected` \"q\" 'q' \\ $HOME\nsecond line; touch injected";
    // The main login needs no folder. Secondary logins without one now fail
    // closed before a script can run, so use a valid login to test quoting.
    let account = SignInAccount {
        id: "claude-main".into(),
        provider: "claude".into(),
        title: title.into(),
        config_dir: String::new(),
    };
    let s = script(&account, "/usr/bin/true");
    let out = std::process::Command::new(zsh)
        .args(["-f", "-c", &s])
        .current_dir(&dir)
        .output()
        .unwrap();
    let printed = String::from_utf8_lossy(&out.stdout);
    assert!(!dir.join("injected").exists(), "nothing in the name ran");
    assert!(
        printed.contains("claude$(touch injected) `touch injected`"),
        "{printed}"
    );
    assert!(printed.contains("$HOME second line"), "{printed}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A login being added, as the runner makes one, with `claude` in place of the
/// CLI: `$CLAUDE_CONFIG_DIR/ran` gets a line for each thing it's asked to do.
struct Rig {
    home: PathBuf,
    login: NewLogin,
    account: SignInAccount,
}

impl Rig {
    /// None where there's no zsh to run a script with.
    fn new(name: &str, claude: &str) -> Option<Rig> {
        use std::os::unix::fs::PermissionsExt as _;
        if !Path::new("/bin/zsh").exists() {
            return None;
        }
        let home = std::env::temp_dir().join(format!("tb-{name}'s sign in {}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let dir = home.join("accounts/claude-2");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".threadbear-adding"), "abc").unwrap();
        let answer = serde_json::json!({ "accountId": "claude-2", "configDir": dir.to_str().unwrap(), "marker": "abc" });
        let login = NewLogin::from_answer(&answer, &home).unwrap();
        let cli = home.join("claude");
        let text = format!("#!/bin/sh\necho \"$*\" >> \"$CLAUDE_CONFIG_DIR/ran\"\n{claude}\n");
        std::fs::write(&cli, text).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o700)).unwrap();
        let account = SignInAccount {
            id: login.id.clone(),
            provider: "claude".into(),
            title: "another Claude login".into(),
            config_dir: login.config_dir.clone(),
        };
        Some(Rig {
            home,
            login,
            account,
        })
    }

    fn file(&self, name: &str) -> PathBuf {
        self.home.join(name)
    }

    /// Terminal opening the script, from a file as it does.
    fn open(&self, name: &str) -> std::process::Child {
        let file = self.file(name);
        let cli = self.home.join("claude");
        let text = sign_in_new_login_script(
            &self.account,
            cli.to_str().unwrap(),
            "claude auth login",
            "Claude",
            &self.home,
            &self.login.marker,
            &file,
        );
        run(&file, &text)
    }

    /// What the CLI was asked, a line each.
    fn ran(&self) -> String {
        std::fs::read_to_string(Path::new(&self.login.config_dir).join("ran")).unwrap_or_default()
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

fn run(file: &Path, text: &str) -> std::process::Child {
    std::fs::write(file, text).unwrap();
    std::process::Command::new("/bin/zsh")
        .arg("-f")
        .arg(file)
        .env("ANTHROPIC_API_KEY", "a key of the person's own")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap()
}

fn said(child: std::process::Child) -> (String, bool) {
    let out = child.wait_with_output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    (text, out.status.success())
}

fn wait_for(what: &str, is_so: impl Fn() -> bool) {
    for _ in 0..200 {
        if is_so() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("never: {what}");
}

#[test]
fn a_second_terminal_on_the_same_login_stops() {
    let Some(rig) = Rig::new("second", "exec sleep 60") else {
        return;
    };
    assert!(!rig.login.terminal_open(), "not opened yet");
    let mut first = rig.open("first.command");
    wait_for("the first signing in", || rig.ran() == "auth login\n");
    assert!(rig.login.terminal_open());
    assert!(!rig.file("first.command").exists(), "it takes itself away");

    let (words, well) = said(rig.open("second.command"));
    assert!(
        words.contains("already open in another Terminal"),
        "{words}"
    );
    assert!(!well && !rig.file("second.command").exists());
    assert_eq!(rig.ran(), "auth login\n", "the second asked nothing");
    assert!(
        rig.login.terminal_open(),
        "nor did it take the first's lock"
    );

    // The window closed: the next Add opens it again.
    first.kill().unwrap();
    first.wait().unwrap();
    assert!(!rig.login.terminal_open());
    let mut again = rig.open("third.command");
    wait_for("signing in again", || rig.ran().lines().count() == 2);
    again.kill().unwrap();
    again.wait().unwrap();
}

#[test]
fn no_token_is_made_for_a_login_nobody_signed_in_to() {
    // The sign-in failed.
    let Some(rig) = Rig::new("failed", "exit 1") else {
        return;
    };
    let (words, well) = said(rig.open("a.command"));
    assert!(words.contains("Not signed in.") && !well, "{words}");
    assert!(!words.contains("Now a token"), "{words}");
    assert_eq!(rig.ran(), "auth login\n");
    drop(rig);

    // Given up, with the CLI ending well all the same. A key in the shell
    // isn't a sign-in.
    let gave_up = "[ \"$2\" = login ] || [ -n \"$ANTHROPIC_API_KEY\" ]";
    let Some(rig) = Rig::new("given up", gave_up) else {
        return;
    };
    let (words, well) = said(rig.open("a.command"));
    assert!(words.contains("Not signed in.") && !well, "{words}");
    assert_eq!(rig.ran(), "auth login\nauth status\n");
    // The setup cards' Sign in… stops there too.
    let cli = rig.file("claude");
    let file = rig.file("b.command");
    let text = sign_in_for_a_year_script(
        &rig.account,
        cli.to_str().unwrap(),
        "claude auth login",
        "Claude",
        &rig.home,
    );
    let (words, well) = said(run(&file, &once(&text, &file)));
    assert!(words.contains("Not signed in.") && !well, "{words}");
    assert!(!file.exists());
    drop(rig);

    // Signed in: on to the token, for the same login.
    let Some(rig) = Rig::new("signed in", "exit 0") else {
        return;
    };
    let (words, _) = said(rig.open("a.command"));
    assert!(words.contains("Now a token"), "{words}");
    assert!(rig.ran().starts_with("auth login\nauth status\n"));
}

#[test]
fn a_script_opened_after_its_login_was_added_signs_nothing_in() {
    let Some(rig) = Rig::new("late", "exit 0") else {
        return;
    };
    // The runner takes the marker off once the CLI says it's signed in.
    std::fs::remove_file(&rig.login.marker).unwrap();
    let (words, well) = said(rig.open("late.command"));
    assert!(words.contains("added already") && !well, "{words}");
    assert_eq!(rig.ran(), "");
    assert!(
        !rig.login.marker.exists(),
        "nor does it put the marker back"
    );
}
