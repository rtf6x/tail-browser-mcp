pub(super) const EMPTY_ID: &str = "no-browsers";
pub(super) const EMPTY_LABEL: &str = "No browsers connected";

pub(super) struct StatusTitle(&'static str);

impl StatusTitle {
    pub(super) fn new(initial: &'static str) -> Self {
        Self(initial)
    }

    pub(super) fn update<E>(
        &mut self,
        title: &'static str,
        set_text: impl FnOnce(&str) -> Result<(), E>,
    ) -> Result<(), E> {
        if self.0 != title {
            set_text(title)?;
            self.0 = title;
        }
        Ok(())
    }
}

type Rows = Vec<(String, String)>;

pub(super) struct BrowserMenu(Option<Rows>);

impl BrowserMenu {
    pub(super) fn with_placeholder() -> Self {
        Self(Some(vec![(EMPTY_ID.into(), EMPTY_LABEL.into())]))
    }

    pub(super) fn update<'a>(
        &mut self,
        browsers: impl Iterator<Item = (&'a str, Option<&'a str>)>,
        mut remove_first: impl FnMut() -> Result<bool, ()>,
        mut append: impl FnMut(&str, &str) -> Result<(), ()>,
    ) -> Result<(), ()> {
        let mut rows: Rows = browsers
            .map(|(id, kind)| (format!("browser-{id}"), format!("{id} ({})", kind.unwrap_or("unknown"))))
            .collect();
        if rows.is_empty() {
            rows.push((EMPTY_ID.into(), EMPTY_LABEL.into()));
        }
        rows.sort_unstable();
        if self.0.as_ref() == Some(&rows) {
            return Ok(());
        }
        self.0 = None;
        while remove_first()? {}
        for (id, label) in &rows {
            append(id, label)?;
        }
        self.0 = Some(rows);
        Ok(())
    }
}

// Writes and callback application are serialized on the UI thread. The poll
// worker only reads a ticket before starting its HTTP request.
#[derive(Default)]
pub(super) struct SidecarEpoch(std::sync::atomic::AtomicU64);

impl SidecarEpoch {
    pub(super) fn advance(&self) -> u64 {
        self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1
    }

    pub(super) fn running(&self) -> Option<u64> {
        let epoch = self.0.load(std::sync::atomic::Ordering::SeqCst);
        (epoch % 2 == 1).then_some(epoch)
    }

    pub(super) fn if_current(&self, ticket: u64, apply: impl FnOnce()) {
        if self.running() == Some(ticket) {
            apply();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn stable_status_never_calls_the_native_title_setter() {
        let mut status = StatusTitle::new("Status: stopped");
        let mut writes = Vec::new();
        for title in [
            "Status: stopped", "Status: starting…", "Status: starting…",
            "Status: running", "Status: running", "Status: starting…",
            "Status: running", "Status: stopped", "Status: stopped",
            "Status: error (see logs)", "Status: error (see logs)",
            "Status: starting…", "Status: running", "Status: stopped",
        ] {
            status.update(title, |text| {
                writes.push(text.to_owned());
                Ok::<_, ()>(())
            }).unwrap();
        }
        assert_eq!(writes, [
            "Status: starting…", "Status: running", "Status: starting…",
            "Status: running", "Status: stopped", "Status: error (see logs)",
            "Status: starting…", "Status: running", "Status: stopped",
        ]);
    }

    #[test]
    fn failed_status_write_preserves_last_applied_title_and_retries() {
        let mut status = StatusTitle::new("Status: starting…");
        assert_eq!(status.update("Status: running", |_| Err(())), Err(()));
        status.update("Status: starting…", |_| -> Result<(), ()> {
            panic!("last successfully applied title was rewritten")
        }).unwrap();
        let mut writes = Vec::new();
        for _ in 0..2 {
            status.update("Status: running", |text| {
                writes.push(text.to_owned());
                Ok::<_, ()>(())
            }).unwrap();
        }
        assert_eq!(writes, ["Status: running"]);
    }

    struct Tray {
        menu: BrowserMenu,
        items: RefCell<Rows>,
    }

    impl Tray {
        fn new() -> Self {
            Self {
                menu: BrowserMenu::with_placeholder(),
                items: RefCell::new(vec![(EMPTY_ID.into(), EMPTY_LABEL.into())]),
            }
        }

        // Include even the final unsuccessful remove_at probe in the call count.
        fn update(&mut self, browsers: &[(&str, Option<&str>)]) -> (usize, usize) {
            let (mut removes, mut appends) = (0, 0);
            self.menu.update(
                browsers.iter().copied(),
                || {
                    removes += 1;
                    let mut items = self.items.borrow_mut();
                    if items.is_empty() {
                        return Ok(false);
                    }
                    items.remove(0);
                    Ok(true)
                },
                |id, label| {
                    appends += 1;
                    self.items.borrow_mut().push((id.into(), label.into()));
                    Ok(())
                },
            ).unwrap();
            (removes, appends)
        }
    }

    #[test]
    fn failed_append_does_not_mark_inventory_as_rendered() {
        let mut tray = Tray::new();
        let rows = [("a", None)];
        let result = tray.menu.update(
            rows.into_iter(),
            || Ok(tray.items.borrow_mut().pop().is_some()),
            |_, _| Err(()),
        );
        assert_eq!(result, Err(()));
        assert_eq!(tray.update(&rows), (1, 1));
        assert_eq!(tray.update(&rows), (0, 0));
    }

    #[test]
    fn stop_and_restart_reject_old_poll_and_exit_callbacks() {
        let mut tray = Tray::new();
        let epoch = SidecarEpoch::default();
        let old = epoch.advance();
        assert_eq!(epoch.running(), Some(old));
        epoch.if_current(old, || assert_eq!(tray.update(&[("old", None)]), (2, 1)));
        epoch.advance();
        assert_eq!(epoch.running(), None);
        assert_eq!(tray.update(&[]), (2, 1));
        epoch.if_current(old, || panic!("late poll applied after stop"));
        let new = epoch.advance();
        epoch.if_current(new, || assert_eq!(tray.update(&[("new", None)]), (2, 1)));
        epoch.if_current(old, || panic!("old poll or child exit applied after restart"));
        assert_eq!(tray.items.into_inner()[0].0, "browser-new");
    }

    #[test]
    fn setup_placeholder_and_repeated_empty_do_not_touch_menu() {
        let mut tray = Tray::new();
        assert_eq!(tray.update(&[]), (0, 0));
        assert_eq!(tray.update(&[]), (0, 0));
        assert_eq!(tray.items.into_inner(), vec![(EMPTY_ID.into(), EMPTY_LABEL.into())]);
    }

    #[test]
    fn only_displayed_inventory_changes_touch_menu() {
        let mut tray = Tray::new();
        let a = ("a", Some("Firefox"));
        let b = ("b", None);
        assert_eq!(tray.update(&[a]), (2, 1));
        assert_eq!(tray.update(&[a]), (0, 0));
        assert_eq!(tray.update(&[b, a]), (2, 2));
        assert_eq!(tray.update(&[a, ("b", Some("unknown"))]), (0, 0));
        assert_eq!(tray.update(&[a, ("b", Some("Chrome"))]), (3, 2));
        assert_eq!(tray.items.borrow()[1], ("browser-b".into(), "b (Chrome)".into()));
        assert_eq!(tray.update(&[b]), (3, 1));
        assert_eq!(tray.update(&[]), (2, 1));
        assert_eq!(tray.update(&[]), (0, 0));
    }
}
