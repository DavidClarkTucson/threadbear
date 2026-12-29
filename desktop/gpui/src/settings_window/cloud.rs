// Settings › Runners' Cloud: the owner's personal cloud runner while there is
// one (docs/cloud-runner.md). How it is, who pays for it and where it is, its
// sign-in to Codex, and the way to delete it. It's set up from Runs on, in a window of its own
// (cloud_setup.rs), so there's nothing here until it exists. With the
// experiment off it's still here, as it's still paid for: only that it's
// there and Delete, as the runner says no more then.
use super::{row_with, section, SettingsWindow};
use crate::a11y::A11yRole as _;
use crate::app::Threadbear;
use crate::cloud_card::{cloud_button, cloud_code};
use crate::style::{self, px};
use crate::tips::Tip as _;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::{h_flex, v_flex, ActiveTheme as _, Disableable as _, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
use threadbear_core::cloud::{self, Card, CloudRunner, Mark, Press};

const ABOUT: &str = "Your own machine on Fly. Its threads go on with your Mac off, and it sleeps when none is running.\n\nIt's set up from Runs on, under a new thread's message box. Its Claude logins are on its card above. Codex has a sign-in of its own there, as OpenAI asks for one on each machine.";
const ASK: &str = "explain what Cloud is, what it costs and what is running on it.";

/// A button of the section's: what it says, its tip and what it does.
struct Act {
    id: &'static str,
    label: &'static str,
    tip: &'static str,
    press: Press,
}

fn acts(runner: &CloudRunner) -> Vec<Act> {
    let id = runner.runner_id.clone();
    match runner.state.as_str() {
        "removing" if runner.refused => vec![
            Act {
                id: "settings-cloud-open",
                label: "Open fly.io",
                tip: "Open its app on fly.io, to delete it there",
                press: Press::Page(runner.app_url()),
            },
            Act {
                id: "settings-cloud-gone",
                label: "I've deleted it",
                tip: "Forget Cloud here, once its app is gone from fly.io",
                press: Press::Gone(id),
            },
        ],
        "removing" => Vec::new(),
        // Nothing's left to delete but the note of it.
        "failed" => vec![Act {
            id: "settings-cloud-clear",
            label: "Clear",
            tip: "Put this away. Nothing of it is left on Fly",
            press: Press::Gone(id),
        }],
        _ => vec![Act {
            id: "settings-cloud-delete",
            label: "Delete Cloud…",
            tip: "Delete its machine and everything on its disk. It asks first",
            press: Press::Remove(id),
        }],
    }
}

/// Its facts as the section lists them, the ones that are known.
fn facts(runner: &CloudRunner) -> Vec<(&'static str, String)> {
    let mut facts = Vec::new();
    if !runner.org.is_empty() {
        facts.push(("Paid for by", format!("{} on Fly", runner.org)));
    }
    if !runner.region.is_empty() {
        facts.push(("Region", cloud::region_name(&runner.region)));
    }
    facts
}

/// Signing Cloud in to Codex: whose login it has, or the code to type.
fn codex_row(
    app: &WeakEntity<Threadbear>,
    card: &Card,
    busy: Option<&Press>,
    cx: &App,
) -> AnyElement {
    let buttons = h_flex().flex_wrap().gap(px(8.)).items_center().children(
        card.buttons
            .iter()
            .enumerate()
            .map(|(ix, b)| cloud_button(app, ix, b, None, busy)),
    );
    let words = v_flex()
        .id("settings-cloud-codex")
        .test_support()
        .py(px(4.))
        .gap(px(3.))
        .child(h_flex().gap(px(6.)).child(card.title.clone()).children(
            (card.mark == Mark::Spinner).then(|| {
                crate::spinner::Spinner::new()
                    .color(style::secondary_text(cx))
                    .with_size(px(12.))
            }),
        ))
        .child(
            div()
                .text_color(if card.mark == Mark::Trouble {
                    style::needs_you(cx)
                } else {
                    style::secondary_text(cx)
                })
                .child(card.text.clone()),
        );
    // One line until there's a code to type or something to put right.
    if card.buttons.len() == 1 {
        return row_with(words.into_any_element(), buttons.into_any_element(), cx);
    }
    let body = words.child(
        v_flex()
            .pt(px(6.))
            .gap(px(8.))
            .children(card.code.as_deref().map(|code| cloud_code(code, cx)))
            .child(buttons),
    );
    row_with(body.into_any_element(), div().into_any_element(), cx)
}

impl SettingsWindow {
    pub(super) fn cloud_section(&self, cx: &App) -> Option<AnyElement> {
        let app = self.app.upgrade()?;
        let (runner, codex, busy, error) = {
            let t = app.read(cx);
            (
                t.cloud_for_settings()?,
                t.cloud_codex_card(),
                t.cloud.busy.clone(),
                t.cloud.error.clone(),
            )
        };
        let secondary = style::secondary_text(cx);
        let mut buttons = h_flex().flex_none().gap(px(8.)).items_center();
        for act in acts(&runner) {
            let (app, press) = (self.app.clone(), act.press.clone());
            buttons = buttons.child(
                div()
                    .id(act.id)
                    .test_support()
                    .a11y_role(Role::GenericContainer)
                    .aria_label(act.tip)
                    .child(
                        Button::new(SharedString::from(format!("{}-button", act.id)))
                            .label(act.label)
                            .small()
                            .secondary()
                            .when(busy.as_ref() == Some(&act.press), |s| {
                                s.icon(gpui_kit::assets::IconName::LoaderCircle)
                            })
                            .loading(busy.as_ref() == Some(&act.press))
                            .disabled(busy.is_some())
                            .tooltip(act.tip)
                            .on_click(move |_, window, cx| {
                                app.update(cx, |t, cx| {
                                    t.press_cloud(None, press.clone(), window, cx)
                                })
                                .ok();
                            }),
                    ),
            );
        }
        let state = v_flex()
            .py(px(4.))
            .gap(px(3.))
            .child(
                div()
                    .id("settings-cloud-state")
                    .tip("How Cloud is now")
                    .child(cloud::state_words(&runner)),
            )
            .child(div().text_color(secondary).child(match runner.size {
                Some(size) => format!("{} It sleeps when nothing is running.", size.cost()),
                None => "It sleeps when nothing is running.".to_owned(),
            }))
            .when_some(error, |s, e| {
                s.child(
                    div()
                        .id("settings-cloud-error")
                        .text_color(cx.theme().danger)
                        .tip(e.clone())
                        .child(e),
                )
            });
        let mut rows = vec![row_with(
            state.into_any_element(),
            buttons.into_any_element(),
            cx,
        )];
        rows.extend(facts(&runner).into_iter().map(|(label, value)| {
            row_with(
                div().child(label).into_any_element(),
                div().text_color(secondary).child(value).into_any_element(),
                cx,
            )
        }));
        rows.extend(codex.map(|card| codex_row(&self.app, &card, busy.as_ref(), cx)));
        Some(section("settings-cloud", cloud::NAME, ABOUT, ASK, rows, cx))
    }

    /// The section in the dump, null while there's no Cloud.
    #[cfg(feature = "automation")]
    pub(super) fn cloud_dump(&self, cx: &App) -> serde_json::Value {
        let Some((runner, t)) = self
            .app
            .upgrade()
            .and_then(|app| Some((app.read(cx).cloud_for_settings()?, app)))
        else {
            return serde_json::Value::Null;
        };
        let t = t.read(cx);
        serde_json::json!({
            "state": cloud::state_words(&runner),
            "facts": facts(&runner).into_iter().map(|(l, v)| format!("{l}: {v}")).collect::<Vec<_>>(),
            "buttons": acts(&runner).iter().map(|a| a.label).collect::<Vec<_>>(),
            "codex": t.cloud_codex_card().map(|card| Threadbear::card_dump(&card, t.cloud.busy.as_ref(), None)),
            "busy": t.cloud.busy.is_some(),
            "error": t.cloud.error,
        })
    }
}
