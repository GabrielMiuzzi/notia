//! What the Owner may change in a public space from its site: which notes
//! and folders, the name and first text of a new page, and how a page is
//! linked into the reading order (`nextPage` / `previousPage`). The app
//! reads and writes the files; the rules are here.

use super::{in_items, publishable_path, ItemKind, SpaceItem, PUBLIC_CONTEXT_TAG, PUBLISHED_PROPERTY};
use crate::page_links::{extract_link_path, frontmatter_value, resolve_link_path};

/// Title of the first page of a new group or folder.
pub const FIRST_PAGE_TITLE: &str = "Nueva página";
const MAX_NAME_CHARS: usize = 120;
const FORBIDDEN_NAME_CHARACTERS: [char; 9] = ['/', '\\', ':', '*', '?', '"', '<', '>', '|'];

/// A file or folder name from what the Owner typed: separators and the
/// characters a file system refuses become `-`, spaces collapse and a
/// leading dot goes. `None` when nothing usable is left or it is too long.
pub fn entry_name(title: &str) -> Option<String> {
    let replaced: String = title
        .chars()
        .map(|character| if FORBIDDEN_NAME_CHARACTERS.contains(&character) || character.is_control() { '-' } else { character })
        .collect();
    let name = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let name = name.trim_start_matches('.').trim().trim_end_matches('.').trim().to_string();
    (!name.is_empty() && !name.chars().all(|character| character == '-') && name.chars().count() <= MAX_NAME_CHARS).then_some(name)
}

/// The title as the page's heading: one line, without the characters that
/// would make it something else than a title.
pub fn heading_text(title: &str) -> String {
    title.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A new page: unpublished, with the public context and a heading.
pub fn new_page_source(title: &str, created_at_ms: u64) -> String {
    format!(
        "---\ncreatedAt: {created_at_ms}\nnextPage: N/A\npreviousPage: N/A\ncontexto: \"{PUBLIC_CONTEXT_TAG}\"\n{PUBLISHED_PROPERTY}: false\n---\n# {}\n",
        heading_text(title)
    )
}

/// The `nextPage` / `previousPage` value that points to `path`.
pub fn page_link(path: &str) -> String {
    format!("[[{path}]]")
}

/// The logical path `key` (`nextPage`, `previousPage`) of the note at
/// `path` points to.
pub fn linked_page(source: &str, path: &str, key: &str) -> Option<String> {
    let reference = extract_link_path(&frontmatter_value(source, key)?)?;
    resolve_link_path(&reference, path)
}

fn folders(items: &[SpaceItem]) -> impl Iterator<Item = &SpaceItem> {
    items.iter().filter(|item| item.kind == ItemKind::Folder)
}

/// Whether the Owner may edit, publish or delete the note at `path` from the
/// space: a note the space publishes, saved or a draft.
pub fn is_editable_page(items: &[SpaceItem], path: &str) -> bool {
    publishable_path(path).as_deref() == Some(path) && path.to_lowercase().ends_with(".md") && in_items(items, path)
}

/// Whether the Owner may add pages and folders inside `folder`: one of the
/// space's folders or a folder inside one.
pub fn is_creatable_folder(items: &[SpaceItem], folder: &str) -> bool {
    if publishable_path(folder).as_deref() != Some(folder) {
        return false;
    }
    let lower = folder.to_lowercase();
    folders(items).any(|item| {
        let root = item.path.to_lowercase();
        lower == root || lower.starts_with(&format!("{root}/"))
    })
}

/// Whether `folder` is one of the space's own folders: its subfolders are
/// the groups of the index.
pub fn is_space_folder(items: &[SpaceItem], folder: &str) -> bool {
    folders(items).any(|item| item.path.eq_ignore_ascii_case(folder))
}

/// The folder of the note at `path`; empty at the library root.
pub fn parent_folder(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

/// The reading-order properties of a page.
pub const LINK_PROPERTIES: [&str; 2] = ["nextPage", "previousPage"];

/// The revision of a page's pending version (the changes of a published
/// page the Owner has not merged yet): it names its content.
pub fn pending_revision(content: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(content.as_bytes());
    let hex: String = digest.iter().take(16).map(|byte| format!("{byte:02x}")).collect();
    format!("pending-{hex}")
}

/// The reading-order links the pending version of the page at `path`
/// changes against its published note: `(key, published value, pending
/// value)`, with `N/A` for a missing one. Two values that point to the same
/// page are the same link.
pub fn changed_links(published: &str, pending: &str, path: &str) -> Vec<(&'static str, String, String)> {
    LINK_PROPERTIES
        .into_iter()
        .filter_map(|key| {
            let target = |source: &str| linked_page(source, path, key).map(|target| target.to_lowercase());
            if target(published) == target(pending) {
                return None;
            }
            let value = |source: &str| frontmatter_value(source, key).filter(|value| !value.trim().is_empty()).unwrap_or_else(|| "N/A".to_string());
            Some((key, value(published), value(pending)))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pending_version_names_its_content() {
        assert_eq!(pending_revision("a"), pending_revision("a"));
        assert_ne!(pending_revision("a"), pending_revision("b"));
        assert!(pending_revision("a").starts_with("pending-"));
    }

    #[test]
    fn only_links_to_another_page_count_as_changed() {
        let published = "---\nnextPage: \"[[Wiki/dos.md]]\"\npreviousPage: N/A\n---\n# Uno\n";
        let same_target = "---\nnextPage: \"[[dos]]\"\npreviousPage: N/A\n---\n# Uno, editada\n";
        assert!(changed_links(published, same_target, "Wiki/uno.md").is_empty());
        let moved = "---\nnextPage: \"[[Wiki/tres.md]]\"\npreviousPage: \"[[Wiki/cero.md]]\"\n---\n# Uno\n";
        assert_eq!(
            changed_links(published, moved, "Wiki/uno.md"),
            vec![
                ("nextPage", "[[Wiki/dos.md]]".to_string(), "[[Wiki/tres.md]]".to_string()),
                ("previousPage", "N/A".to_string(), "[[Wiki/cero.md]]".to_string()),
            ]
        );
    }

    fn items() -> Vec<SpaceItem> {
        vec![SpaceItem { path: "Curso".into(), kind: ItemKind::Folder }, SpaceItem { path: "Notas/guia.md".into(), kind: ItemKind::File }]
    }

    #[test]
    fn names_keep_what_a_file_system_accepts() {
        assert_eq!(entry_name("  Instalación   rápida "), Some("Instalación rápida".into()));
        assert_eq!(entry_name("a/b:c?"), Some("a-b-c-".into()));
        assert_eq!(entry_name("..oculta"), Some("oculta".into()));
        assert_eq!(entry_name("   "), None);
        assert_eq!(entry_name("///"), None);
        assert_eq!(entry_name(&"x".repeat(121)), None);
    }

    #[test]
    fn a_new_page_is_an_unpublished_public_note() {
        let source = new_page_source("  Primeros\npasos ", 7);
        assert!(source.starts_with("---\ncreatedAt: 7\n"));
        assert!(super::super::is_unpublished(&source));
        assert!(super::super::is_public_context(crate::library_graph::frontmatter_context(&source).as_deref()));
        assert!(source.ends_with("---\n# Primeros pasos\n"));
    }

    #[test]
    fn the_owner_only_reaches_what_the_space_publishes() {
        let items = items();
        assert!(is_editable_page(&items, "Curso/tema/uno.md"));
        assert!(is_editable_page(&items, "Notas/guia.md"));
        assert!(!is_editable_page(&items, "Notas/otra.md"));
        assert!(!is_editable_page(&items, "Curso/../secreto.md"));
        assert!(!is_editable_page(&items, "Curso/.agent/x.md"));
        assert!(!is_editable_page(&items, "Curso/imagen.png"));
        assert!(is_creatable_folder(&items, "Curso"));
        assert!(is_creatable_folder(&items, "curso/tema"));
        assert!(!is_creatable_folder(&items, "Notas"));
        assert!(!is_creatable_folder(&items, "Curso2"));
        assert!(!is_creatable_folder(&items, "Curso/../x"));
        assert!(is_space_folder(&items, "curso"));
        assert!(!is_space_folder(&items, "Curso/tema"));
    }

    #[test]
    fn page_links_resolve_from_the_note() {
        let source = "---\nnextPage: \"[[Curso/dos.md]]\"\npreviousPage: N/A\n---\n";
        assert_eq!(linked_page(source, "Curso/uno.md", "nextPage").as_deref(), Some("Curso/dos.md"));
        assert_eq!(linked_page(source, "Curso/uno.md", "previousPage"), None);
        assert_eq!(linked_page("---\nnextPage: tres\n---\n", "Curso/uno.md", "nextPage").as_deref(), Some("Curso/tres.md"));
        assert_eq!(page_link("Curso/dos.md"), "[[Curso/dos.md]]");
        assert_eq!(parent_folder("Curso/tema/uno.md"), "Curso/tema");
    }
}
