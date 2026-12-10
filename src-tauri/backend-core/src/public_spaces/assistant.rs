//! The Owner's writing assistant of a wiki: the AI chat of the site, one per
//! space, that reads, searches, suggests and changes that wiki's pages and
//! nothing else. This module holds its rules: the tools, their arguments,
//! the exact replacements of an edit, the body of a page apart from its
//! frontmatter (which the wiki keeps: context, reading order, publication)
//! and the context block of a turn. The app reads and writes the pages with
//! the same checks as the editor of the site.

use serde::Deserialize;
use serde_json::{json, Value};

use super::editing::parent_folder;
use super::site::ListedPage;
use crate::error::BackendError;
use crate::markdown_editing::without_frontmatter;

pub const LIST_TOOL: &str = "wiki_list_pages";
pub const READ_TOOL: &str = "wiki_read_page";
pub const SEARCH_TOOL: &str = "wiki_search";
pub const EDIT_TOOL: &str = "wiki_edit_page";
pub const WRITE_TOOL: &str = "wiki_write_page";
pub const CREATE_TOOL: &str = "wiki_create_page";

pub const WIKI_READ_TOOLS: [&str; 3] = [LIST_TOOL, READ_TOOL, SEARCH_TOOL];
/// They ask for confirmation, with the change to check.
pub const WIKI_WRITE_TOOLS: [&str; 3] = [EDIT_TOOL, WRITE_TOOL, CREATE_TOOL];

/// Replacements of one `wiki_edit_page`.
pub const MAX_EDITS: usize = 50;
/// Longest page body the assistant writes, as the editor of the site.
pub const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Messages of the wiki's chat the agent reads back, and that it keeps.
pub const MAX_KEPT_MESSAGES: usize = 200;

pub fn is_wiki_tool(name: &str) -> bool {
    WIKI_READ_TOOLS.contains(&name) || WIKI_WRITE_TOOLS.contains(&name)
}

pub fn is_wiki_write_tool(name: &str) -> bool {
    WIKI_WRITE_TOOLS.contains(&name)
}

fn arguments<T: for<'de> Deserialize<'de>>(tool: &str, value: &Value) -> Result<T, BackendError> {
    serde_json::from_value(value.clone()).map_err(|error| BackendError::invalid_input(format!("Argumentos inválidos para {tool}: {error}.")))
}

fn required(value: &str, what: &str) -> Result<String, BackendError> {
    let value = value.trim();
    if value.is_empty() {
        return Err(BackendError::invalid_input(format!("Falta {what}.")));
    }
    Ok(value.to_string())
}

/// `wiki_read_page`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadArgs {
    pub path: String,
}

/// `wiki_search`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchArgs {
    pub query: String,
}

/// One exact replacement of `wiki_edit_page`.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TextEdit {
    pub old_text: String,
    pub new_text: String,
}

/// `wiki_edit_page`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditArgs {
    pub path: String,
    pub edits: Vec<TextEdit>,
}

/// `wiki_write_page`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteArgs {
    pub path: String,
    pub content: String,
}

/// `wiki_create_page`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateArgs {
    pub folder: String,
    pub title: String,
    #[serde(default)]
    pub content: Option<String>,
    /// The page the new one follows in the reading order.
    #[serde(default)]
    pub after: Option<String>,
}

pub fn read_args(value: &Value) -> Result<ReadArgs, BackendError> {
    let args: ReadArgs = arguments(READ_TOOL, value)?;
    Ok(ReadArgs { path: required(&args.path, "path")? })
}

pub fn search_args(value: &Value) -> Result<SearchArgs, BackendError> {
    let args: SearchArgs = arguments(SEARCH_TOOL, value)?;
    Ok(SearchArgs { query: required(&args.query, "query")? })
}

pub fn edit_args(value: &Value) -> Result<EditArgs, BackendError> {
    let args: EditArgs = arguments(EDIT_TOOL, value)?;
    if args.edits.is_empty() || args.edits.len() > MAX_EDITS {
        return Err(BackendError::invalid_input(format!("edits lleva entre 1 y {MAX_EDITS} reemplazos.")));
    }
    Ok(EditArgs { path: required(&args.path, "path")?, edits: args.edits })
}

pub fn write_args(value: &Value) -> Result<WriteArgs, BackendError> {
    let args: WriteArgs = arguments(WRITE_TOOL, value)?;
    check_body(&args.content)?;
    Ok(WriteArgs { path: required(&args.path, "path")?, content: args.content })
}

pub fn create_args(value: &Value) -> Result<CreateArgs, BackendError> {
    let args: CreateArgs = arguments(CREATE_TOOL, value)?;
    if let Some(content) = args.content.as_deref().filter(|content| !content.trim().is_empty()) {
        check_body(content)?;
    }
    Ok(CreateArgs {
        folder: args.folder.trim().trim_matches('/').to_string(),
        title: required(&args.title, "title")?,
        content: args.content.filter(|content| !content.trim().is_empty()),
        after: args.after.map(|after| after.trim().to_string()).filter(|after| !after.is_empty()),
    })
}

fn check_body(body: &str) -> Result<(), BackendError> {
    if body.trim().is_empty() {
        return Err(BackendError::invalid_input("El contenido de la página no puede quedar vacío."));
    }
    if body.len() > MAX_BODY_BYTES {
        return Err(BackendError::invalid_input("La página es demasiado grande."));
    }
    // The frontmatter is the wiki's: a body that starts one would add another.
    if body.trim_start().starts_with("---") {
        return Err(BackendError::invalid_input(
            "Escribí solo el cuerpo de la página, sin frontmatter (---): la wiki conserva sus propiedades.",
        ));
    }
    Ok(())
}

/// A page split in its frontmatter (with its closing line) and its body.
pub fn split_page(source: &str) -> (&str, &str) {
    let body = without_frontmatter(source);
    (&source[..source.len() - body.len()], body)
}

/// The page with `body` after the frontmatter `head` it had.
pub fn with_body(head: &str, body: &str) -> String {
    if head.is_empty() || head.ends_with('\n') {
        format!("{head}{body}")
    } else {
        format!("{head}\n{body}")
    }
}

/// The body of a new page: `content` as written when it starts with its
/// title, or else under `# title`.
pub fn new_page_body(title: &str, content: &str) -> String {
    let content = content.trim_start_matches(['\n', '\r']);
    if content.trim_start().starts_with("# ") {
        content.to_string()
    } else {
        format!("# {}\n\n{content}", super::editing::heading_text(title))
    }
}

/// One replacement as the confirmation shows it, with the lines of the body
/// it touches (from 1).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppliedEdit {
    pub start_line: u32,
    pub end_line: u32,
    pub old_text: String,
    pub new_text: String,
}

fn line_at(text: &str, offset: usize) -> u32 {
    1 + text[..offset].matches('\n').count() as u32
}

/// Applies `edits` in order to `body`: each `oldText` must appear exactly
/// once in the text as the previous edits left it. Errors say what to fix,
/// so the model can try again.
pub fn apply_edits(body: &str, edits: &[TextEdit]) -> Result<(String, Vec<AppliedEdit>), BackendError> {
    let mut text = body.to_string();
    let mut applied = Vec::with_capacity(edits.len());
    for (index, edit) in edits.iter().enumerate() {
        let number = index + 1;
        if edit.old_text.is_empty() {
            return Err(BackendError::invalid_input(format!("El reemplazo {number} no tiene oldText.")));
        }
        if edit.old_text == edit.new_text {
            return Err(BackendError::invalid_input(format!("El reemplazo {number} no cambia nada.")));
        }
        let mut found = text.match_indices(&edit.old_text);
        let Some((start, _)) = found.next() else {
            return Err(BackendError::invalid_input(format!(
                "El oldText del reemplazo {number} no aparece en la página. Leela de nuevo con {READ_TOOL} y copiá el texto exacto."
            )));
        };
        if found.next().is_some() {
            return Err(BackendError::invalid_input(format!(
                "El oldText del reemplazo {number} aparece más de una vez. Sumale texto de alrededor para que sea único."
            )));
        }
        let start_line = line_at(&text, start);
        let end_line = line_at(&text, start + edit.old_text.len());
        text.replace_range(start..start + edit.old_text.len(), &edit.new_text);
        applied.push(AppliedEdit { start_line, end_line, old_text: edit.old_text.clone(), new_text: edit.new_text.clone() });
    }
    if text.len() > MAX_BODY_BYTES {
        return Err(BackendError::invalid_input("La página quedaría demasiado grande."));
    }
    Ok((text, applied))
}

/// `wiki_list_pages`: the wiki in reading order. `pending` says which pages
/// have changes readers do not see until Merge.
pub fn pages_view(name: &str, roots: &[String], pages: &[ListedPage<'_>], pending: impl Fn(&str) -> bool) -> Value {
    let pages: Vec<Value> = pages
        .iter()
        .map(|page| {
            json!({
                "path": page.path,
                "title": page.title,
                "folder": parent_folder(page.path),
                "published": !page.draft,
                "pendingChanges": pending(page.path),
            })
        })
        .collect();
    json!({ "wiki": name, "folders": roots, "pageCount": pages.len(), "pages": pages })
}

/// The context of a turn of the wiki's chat: which wiki and which page the
/// Owner has open. The pages themselves come from the tools.
pub fn context_block(name: &str, page_count: usize, open_page: Option<(&str, &str)>) -> String {
    let open = match open_page {
        Some((path, title)) => format!("Página abierta ahora: «{title}» ({path})."),
        None => "No hay una página abierta ahora.".to_string(),
    };
    format!(
        "Sos el asistente de escritura de la wiki «{name}» ({page_count} páginas), en el sitio de la wiki con su Owner. Este chat es de toda la wiki: sigue entre las páginas.\n{open}\nSolo trabajás sobre esta wiki, con sus herramientas wiki_*; no tenés la biblioteca, la memoria ni otras herramientas de Notia."
    )
}

/// What the person sees in the confirmation of a whole page.
pub fn write_summary(title: &str, published: bool) -> String {
    if published {
        format!("Reescribir «{title}» (queda pendiente hasta Merge)")
    } else {
        format!("Reescribir «{title}»")
    }
}

/// What the person sees in the confirmation of an edit.
pub fn edit_summary(title: &str, count: usize, published: bool) -> String {
    let changes = if count == 1 { "1 cambio".to_string() } else { format!("{count} cambios") };
    if published {
        format!("Editar «{title}»: {changes} (queda pendiente hasta Merge)")
    } else {
        format!("Editar «{title}»: {changes}")
    }
}

/// What the tool tells the model about where a change went.
pub fn saved_note(pending: bool) -> &'static str {
    if pending {
        "La página está publicada: el cambio quedó como versión pendiente. Los lectores la ven igual hasta que el Owner haga Merge."
    } else {
        "Guardado en la página (es un borrador: los lectores no la ven hasta publicarla)."
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(old: &str, new: &str) -> TextEdit {
        TextEdit { old_text: old.into(), new_text: new.into() }
    }

    #[test]
    fn the_frontmatter_stays_out_of_the_body() {
        let source = "---\ncontexto: \"#Publico\"\n---\n# Uno\nTexto\n";
        let (head, body) = split_page(source);
        assert_eq!(head, "---\ncontexto: \"#Publico\"\n---\n");
        assert_eq!(body, "# Uno\nTexto\n");
        assert_eq!(with_body(head, "# Dos\n"), "---\ncontexto: \"#Publico\"\n---\n# Dos\n");
        assert_eq!(split_page("# Sin\n"), ("", "# Sin\n"));
    }

    #[test]
    fn each_edit_replaces_one_exact_place() {
        let (text, applied) = apply_edits("# Uno\nhola\nchau\n", &[edit("hola", "buenas"), edit("chau\n", "chau\nmás\n")]).expect("edits");
        assert_eq!(text, "# Uno\nbuenas\nchau\nmás\n");
        assert_eq!((applied[0].start_line, applied[0].end_line), (2, 2));
        assert_eq!((applied[1].start_line, applied[1].end_line), (3, 4));
    }

    #[test]
    fn a_missing_or_repeated_text_goes_back_to_the_model() {
        assert!(apply_edits("a a", &[edit("a", "b")]).expect_err("repeated").message.contains("más de una vez"));
        assert!(apply_edits("a", &[edit("x", "b")]).expect_err("missing").message.contains("no aparece"));
        assert!(apply_edits("a", &[edit("", "b")]).is_err());
        assert!(apply_edits("a", &[edit("a", "a")]).is_err());
    }

    #[test]
    fn a_body_with_its_own_frontmatter_is_refused() {
        assert!(write_args(&json!({ "path": "W/a.md", "content": "---\nx: 1\n---\n# A" })).is_err());
        assert!(write_args(&json!({ "path": "W/a.md", "content": "  " })).is_err());
        assert!(write_args(&json!({ "path": "W/a.md", "content": "# A\n" })).is_ok());
        assert!(edit_args(&json!({ "path": "W/a.md", "edits": [] })).is_err());
    }

    #[test]
    fn a_new_page_starts_with_its_title() {
        assert_eq!(new_page_body("Guía  rápida", "Paso 1"), "# Guía rápida\n\nPaso 1");
        assert_eq!(new_page_body("Guía", "# Otra\nTexto"), "# Otra\nTexto");
        let args = create_args(&json!({ "folder": "/Wiki/", "title": "Nueva", "content": " ", "after": "" })).expect("args");
        assert_eq!((args.folder.as_str(), args.content, args.after), ("Wiki", None, None));
    }

    #[test]
    fn the_list_says_what_is_published_and_pending() {
        let pages = [
            ListedPage { path: "Wiki/a.md", title: "A", source: "", draft: false },
            ListedPage { path: "Wiki/sub/b.md", title: "B", source: "", draft: true },
        ];
        let view = pages_view("Wiki", &["Wiki".into()], &pages, |path| path == "Wiki/a.md");
        assert_eq!(view["pageCount"], 2);
        assert_eq!(view["pages"][0]["pendingChanges"], true);
        assert_eq!(view["pages"][1]["published"], false);
        assert_eq!(view["pages"][1]["folder"], "Wiki/sub");
        assert!(context_block("Wiki", 2, Some(("Wiki/a.md", "A"))).contains("«A» (Wiki/a.md)"));
    }
}
