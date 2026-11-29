//! Browser document storage over the existing fungOS VFS and the existing
//! Sheets/IronCalc model.
//!
//! This is deliberately not a second spreadsheet engine. A sheet block stores
//! a stable VFS reference (`sheets/<id>.json`); every evaluation goes through
//! [`crate::model::evaluate`], the same IronCalc path used by the Sheets Spore.
//! Documents and workbooks are separate VFS objects so a workbook can be opened
//! or referenced independently without copying formulas into the document.
//!
//! The first slice is single-editor. Writes carry the VFS content id they were
//! based on and [`Vfs::put`] fences stale writes. The existing fungos-vfs CRDT
//! has no WIT/host editor surface, so this slice does not pretend to merge
//! concurrent edits.
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

use fungos_vfs::{ContentId, Expect, NodeRole, Vfs};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};

use crate::model::{self, Tab, Value as CellValue};

pub const DOC_SCHEMA: &str = "fungos.doc/browser@1";
pub const WORKBOOK_SCHEMA: &str = "fungos.sheet/workbook@1";
const DOC_PREFIX: &str = "docs";
const SHEET_PREFIX: &str = "sheets";
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Block {
    Heading {
        id: String,
        level: u8,
        text: String,
    },
    Paragraph {
        id: String,
        text: String,
    },
    Sheet {
        id: String,
        sheet_ref: String,
        title: String,
    },
}

impl Block {
    pub fn id(&self) -> &str {
        match self {
            Self::Heading { id, .. } | Self::Paragraph { id, .. } | Self::Sheet { id, .. } => id,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Doc {
    pub schema: String,
    pub id: String,
    pub title: String,
    pub blocks: Vec<Block>,
    pub updated_at_ms: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Workbook {
    pub schema: String,
    pub id: String,
    pub title: String,
    pub cells: BTreeMap<String, String>,
    /// Derived values are stored beside the formulas for audit/readback. They
    /// are never authoritative: every load and save re-evaluates the cells.
    #[serde(default)]
    pub values: BTreeMap<String, Json>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SheetView {
    pub sheet_ref: String,
    pub title: String,
    pub cells: BTreeMap<String, String>,
    pub values: BTreeMap<String, Json>,
    pub content_id: String,
    pub version: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct DocView {
    pub id: String,
    pub title: String,
    pub blocks: Vec<Block>,
    pub updated_at_ms: u64,
    pub content_id: String,
    pub version: u64,
    pub sheets: BTreeMap<String, SheetView>,
}

#[derive(Debug)]
pub enum StoreError {
    NotFound(String),
    Conflict(String),
    Invalid(String),
    Io(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound(value) => write!(f, "not found: {value}"),
            Self::Conflict(value) => write!(f, "conflict: {value}"),
            Self::Invalid(value) => write!(f, "invalid: {value}"),
            Self::Io(value) => write!(f, "io: {value}"),
        }
    }
}

type Result<T> = std::result::Result<T, StoreError>;

/// A document workspace rooted at an existing fungOS VFS.
pub struct DocStore {
    vfs: Vfs,
}

impl DocStore {
    pub fn open(root: impl Into<PathBuf>) -> Result<Self> {
        Self::open_with_cas(root.into(), None)
    }

    pub fn open_with_cas(root: PathBuf, cas: Option<&std::path::Path>) -> Result<Self> {
        let vfs = Vfs::open_with(root, NodeRole::Full, cas)
            .map_err(|error| StoreError::Io(error.to_string()))?;
        Ok(Self { vfs })
    }

    pub fn vfs(&self) -> &Vfs {
        &self.vfs
    }

    pub fn list(&mut self) -> Result<Vec<Json>> {
        let mut docs = Vec::new();
        for entry in self
            .vfs
            .list(DOC_PREFIX)
            .map_err(io)?
            .into_iter()
            .filter(|entry| entry.path.ends_with(".json"))
        {
            // A malformed object is listed as an error card rather than hiding
            // every other document in the workspace.
            match self.load(&doc_id_from_path(&entry.path)?) {
                Ok(view) => docs.push(json!({
                    "id": view.id,
                    "title": view.title,
                    "updated_at_ms": view.updated_at_ms,
                    "content_id": view.content_id,
                    "version": view.version,
                })),
                Err(error) => docs.push(json!({
                    "id": doc_id_from_path(&entry.path).unwrap_or_default(),
                    "title": "Unreadable document",
                    "error": error.to_string(),
                })),
            }
        }
        docs.sort_by(|left, right| {
            right["updated_at_ms"]
                .as_u64()
                .unwrap_or_default()
                .cmp(&left["updated_at_ms"].as_u64().unwrap_or_default())
        });
        Ok(docs)
    }

    pub fn create(&mut self, title: &str) -> Result<DocView> {
        let now = now_ms();
        let id = make_id();
        let doc = Doc {
            schema: DOC_SCHEMA.into(),
            id: id.clone(),
            title: title.trim().to_string(),
            blocks: vec![
                Block::Heading {
                    id: format!("{id}-h"),
                    level: 1,
                    text: title.trim().to_string(),
                },
                Block::Paragraph {
                    id: format!("{id}-p"),
                    text: "Start typing. Documents save to the VFS; a sheet block is a separate, stable workbook reference.".into(),
                },
            ],
            updated_at_ms: now,
        };
        self.write_doc(&doc, None)?;
        self.load(&id)
    }

    /// The sample is a document, not a screenshot: prose plus an editable
    /// workbook that proves formulas and values survive a VFS round trip.
    pub fn create_sample(&mut self) -> Result<DocView> {
        let created = self.create("Engineering program revenue tracker")?;
        let sheet_ref = self.create_sheet(&created.id, "revenue", "Engineering program revenue")?;
        let mut doc = self.read_doc(&created.id)?;
        doc.blocks.push(Block::Sheet {
            id: format!("{}-sheet", doc.id),
            sheet_ref: sheet_ref.sheet_ref.clone(),
            title: "Engineering program revenue".into(),
        });
        let mut cells = BTreeMap::new();
        cells.insert("A1".into(), "2".into());
        cells.insert("A2".into(), "3".into());
        cells.insert("A3".into(), "=SUM(A1:A2)".into());
        cells.insert("B1".into(), "Engineering program revenue".into());
        let base = created.content_id.clone();
        self.write_doc(&doc, Some(&base))?;
        self.save_sheet(
            &doc.id,
            &sheet_ref.sheet_ref,
            cells,
            Some(&sheet_ref.content_id),
        )?;
        self.load(&doc.id)
    }

    pub fn load(&mut self, id: &str) -> Result<DocView> {
        let doc = self.read_doc(id)?;
        let (content_id, version) = self.doc_meta(id)?;
        let mut sheets = BTreeMap::new();
        for block in &doc.blocks {
            let Block::Sheet { sheet_ref, .. } = block else {
                continue;
            };
            let (workbook, meta) = self.read_workbook(sheet_ref)?;
            sheets.insert(sheet_ref.clone(), sheet_view(sheet_ref, workbook, meta));
        }
        Ok(DocView {
            id: doc.id,
            title: doc.title,
            blocks: doc.blocks,
            updated_at_ms: doc.updated_at_ms,
            content_id,
            version,
            sheets,
        })
    }

    pub fn save_doc(&mut self, id: &str, mut doc: Doc, base: Option<&str>) -> Result<DocView> {
        if doc.id != id {
            return Err(StoreError::Invalid(
                "document id does not match path".into(),
            ));
        }
        if doc.schema != DOC_SCHEMA {
            doc.schema = DOC_SCHEMA.into();
        }
        for block in &doc.blocks {
            match block {
                Block::Heading { id, text, .. } | Block::Paragraph { id, text } => {
                    if id.trim().is_empty() {
                        return Err(StoreError::Invalid("block id is empty".into()));
                    }
                    if text.len() > 1_000_000 {
                        return Err(StoreError::Invalid("block text is too large".into()));
                    }
                }
                Block::Sheet { id, sheet_ref, .. } => {
                    if id.trim().is_empty() || !valid_sheet_ref(sheet_ref) {
                        return Err(StoreError::Invalid("sheet block is invalid".into()));
                    }
                }
            }
        }
        doc.updated_at_ms = now_ms();
        self.write_doc(&doc, base)?;
        self.load(&doc.id)
    }

    pub fn save_sheet(
        &mut self,
        doc_id: &str,
        sheet_ref: &str,
        cells: BTreeMap<String, String>,
        base: Option<&str>,
    ) -> Result<SheetView> {
        let doc = self.read_doc(doc_id)?;
        if !valid_sheet_ref(sheet_ref) {
            return Err(StoreError::Invalid("invalid sheet reference".into()));
        }
        let referenced = doc.blocks.iter().any(
            |block| matches!(block, Block::Sheet { sheet_ref: value, .. } if value == sheet_ref),
        );
        if !referenced {
            return Err(StoreError::Invalid(
                "sheet is not attached to this document".into(),
            ));
        }
        let mut workbook = match self.read_workbook(sheet_ref) {
            Ok((workbook, _)) => workbook,
            Err(StoreError::NotFound(_)) => Workbook {
                schema: WORKBOOK_SCHEMA.into(),
                id: sheet_ref
                    .rsplit('/')
                    .next()
                    .unwrap_or("sheet")
                    .trim_end_matches(".json")
                    .to_string(),
                title: "Sheet".into(),
                cells: BTreeMap::new(),
                values: BTreeMap::new(),
            },
            Err(error) => return Err(error),
        };
        if cells.len() > 10_000 {
            return Err(StoreError::Invalid("too many cells".into()));
        }
        for address in cells.keys() {
            model::parse_address(address)
                .map_err(|error| StoreError::Invalid(error.to_string()))?;
        }
        workbook.cells = cells;
        workbook.values = values_json(&workbook.cells)?;
        let bytes = serde_json::to_vec_pretty(&workbook)
            .map_err(|error| StoreError::Io(error.to_string()))?;
        let expected = parse_base(base)?;
        let expect = expected
            .as_ref()
            .map(Expect::Base)
            .unwrap_or(Expect::Version(0));
        let entry = self
            .vfs
            .put(sheet_ref, &bytes, "application/json", expect)
            .map_err(map_vfs)?;
        Ok(SheetView {
            sheet_ref: sheet_ref.to_string(),
            title: workbook.title,
            cells: workbook.cells,
            values: workbook.values,
            content_id: entry.content_id.to_string(),
            version: entry.version,
        })
    }

    pub fn read_bytes(&mut self, path: &str) -> Result<Vec<u8>> {
        self.vfs.get(path).map_err(map_vfs)
    }

    fn create_sheet(&mut self, doc_id: &str, name: &str, title: &str) -> Result<SheetView> {
        let sheet_ref = format!("{SHEET_PREFIX}/{doc_id}/{name}.json");
        let workbook = Workbook {
            schema: WORKBOOK_SCHEMA.into(),
            id: name.into(),
            title: title.into(),
            cells: BTreeMap::new(),
            values: BTreeMap::new(),
        };
        let bytes = serde_json::to_vec_pretty(&workbook)
            .map_err(|error| StoreError::Io(error.to_string()))?;
        let entry = self
            .vfs
            .put(&sheet_ref, &bytes, "application/json", Expect::Version(0))
            .map_err(map_vfs)?;
        Ok(SheetView {
            sheet_ref,
            title: title.into(),
            cells: BTreeMap::new(),
            values: BTreeMap::new(),
            content_id: entry.content_id.to_string(),
            version: entry.version,
        })
    }

    fn read_doc(&mut self, id: &str) -> Result<Doc> {
        let bytes = self
            .vfs
            .file(&doc_path(id))
            .map_err(map_vfs)?
            .ok_or_else(|| StoreError::NotFound(id.into()))?;
        let bytes = self.vfs.get(&bytes.path).map_err(map_vfs)?;
        let doc: Doc = serde_json::from_slice(&bytes)
            .map_err(|error| StoreError::Invalid(format!("document JSON: {error}")))?;
        if doc.schema != DOC_SCHEMA || doc.id != id {
            return Err(StoreError::Invalid("document schema/id mismatch".into()));
        }
        Ok(doc)
    }

    fn doc_meta(&self, id: &str) -> Result<(String, u64)> {
        let entry = self
            .vfs
            .file(&doc_path(id))
            .map_err(map_vfs)?
            .ok_or_else(|| StoreError::NotFound(id.into()))?;
        Ok((entry.content_id.to_string(), entry.version))
    }

    fn write_doc(&mut self, doc: &Doc, base: Option<&str>) -> Result<fungos_vfs::FileEntry> {
        let bytes =
            serde_json::to_vec_pretty(doc).map_err(|error| StoreError::Io(error.to_string()))?;
        let expected = parse_base(base)?;
        let expect = expected
            .as_ref()
            .map(Expect::Base)
            .unwrap_or(Expect::Version(0));
        self.vfs
            .put(&doc_path(&doc.id), &bytes, "application/json", expect)
            .map_err(map_vfs)
    }

    fn read_workbook(&mut self, sheet_ref: &str) -> Result<(Workbook, (String, u64))> {
        let entry = self
            .vfs
            .file(sheet_ref)
            .map_err(map_vfs)?
            .ok_or_else(|| StoreError::NotFound(sheet_ref.into()))?;
        let bytes = self.vfs.get(sheet_ref).map_err(map_vfs)?;
        let mut workbook: Workbook = serde_json::from_slice(&bytes)
            .map_err(|error| StoreError::Invalid(format!("workbook JSON: {error}")))?;
        if workbook.schema != WORKBOOK_SCHEMA {
            return Err(StoreError::Invalid("workbook schema mismatch".into()));
        }
        workbook.values = values_json(&workbook.cells)?;
        Ok((workbook, (entry.content_id.to_string(), entry.version)))
    }
}

fn sheet_view(sheet_ref: &str, workbook: Workbook, meta: (String, u64)) -> SheetView {
    SheetView {
        sheet_ref: sheet_ref.to_string(),
        title: workbook.title,
        cells: workbook.cells,
        values: workbook.values,
        content_id: meta.0,
        version: meta.1,
    }
}

fn values_json(cells: &BTreeMap<String, String>) -> Result<BTreeMap<String, Json>> {
    let tab = Tab {
        title: "Sheet".into(),
        cells: cells.clone(),
    };
    let values = model::evaluate(&tab).map_err(StoreError::Invalid)?;
    Ok(values
        .into_iter()
        .map(|(address, value)| {
            let value = match value {
                CellValue::Number(number) => json!(number),
                CellValue::Text(text) => json!(text),
            };
            (address, value)
        })
        .collect())
}

fn parse_base(base: Option<&str>) -> Result<Option<ContentId>> {
    base.map(|value| {
        ContentId::parse(value)
            .map_err(|error| StoreError::Invalid(format!("base content id: {error}")))
    })
    .transpose()
}

fn map_vfs(error: fungos_vfs::VfsError) -> StoreError {
    match error {
        fungos_vfs::VfsError::NotFound(value) => StoreError::NotFound(value),
        fungos_vfs::VfsError::Conflict { .. } | fungos_vfs::VfsError::Fenced { .. } => {
            StoreError::Conflict(error.to_string())
        }
        fungos_vfs::VfsError::InvalidPath(value) => StoreError::Invalid(value),
        other => StoreError::Io(other.to_string()),
    }
}

fn io(error: fungos_vfs::VfsError) -> StoreError {
    StoreError::Io(error.to_string())
}

fn doc_path(id: &str) -> String {
    format!("{DOC_PREFIX}/{id}.json")
}

fn valid_sheet_ref(value: &str) -> bool {
    value.starts_with(&format!("{SHEET_PREFIX}/"))
        && value.ends_with(".json")
        && !value.contains("..")
        && !value.contains('\\')
        && value.len() < 512
}

fn doc_id_from_path(path: &str) -> Result<String> {
    let name = path
        .strip_prefix(&format!("{DOC_PREFIX}/"))
        .ok_or_else(|| StoreError::Invalid(format!("not a document path: {path}")))?;
    Ok(name.trim_end_matches(".json").to_string())
}

fn make_id() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    let serial = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    format!("doc-{now:x}-{serial:x}")
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, DocStore) {
        let temp = tempfile::tempdir().unwrap();
        let cas = temp.path().join("cas");
        let store = DocStore::open_with_cas(temp.path().join("vfs"), Some(&cas)).unwrap();
        (temp, store)
    }

    #[test]
    fn formulas_are_recalculated_and_saved() {
        let (_temp, mut store) = store();
        let view = store.create_sample().unwrap();
        let sheet_ref = view
            .blocks
            .iter()
            .find_map(|block| match block {
                Block::Sheet { sheet_ref, .. } => Some(sheet_ref.clone()),
                _ => None,
            })
            .unwrap();
        let sheet = view.sheets.get(&sheet_ref).unwrap();
        assert_eq!(sheet.values["A3"], json!(5.0));

        let base = sheet.content_id.clone();
        let cells = BTreeMap::from([
            ("A1".to_string(), "2".to_string()),
            ("A2".to_string(), "8".to_string()),
            ("A3".to_string(), "=SUM(A1:A2)".to_string()),
        ]);
        let updated = store
            .save_sheet(&view.id, &sheet_ref, cells, Some(&base))
            .unwrap();
        assert_eq!(updated.values["A3"], json!(10.0));

        let reopened = store.load(&view.id).unwrap();
        let sheet = reopened.sheets.get(&sheet_ref).unwrap();
        assert_eq!(sheet.cells["A2"], "8");
        assert_eq!(sheet.cells["A3"], "=SUM(A1:A2)");
        assert_eq!(sheet.values["A3"], json!(10.0));

        let raw = store.read_bytes(&sheet_ref).unwrap();
        let raw = String::from_utf8(raw).unwrap();
        assert!(raw.contains("=SUM(A1:A2)"));
    }

    #[test]
    fn stale_document_write_is_fenced() {
        let (_temp, mut store) = store();
        let view = store.create("Conflict probe").unwrap();
        let doc = store.read_doc(&view.id).unwrap();
        let base = view.content_id.clone();
        let mut first = doc.clone();
        first.title = "first writer".into();
        store.save_doc(&view.id, first, Some(&base)).unwrap();
        let mut stale = doc;
        stale.title = "stale writer".into();
        let error = store
            .save_doc(&view.id, stale, Some(&base))
            .expect_err("stale write must fail");
        assert!(matches!(error, StoreError::Conflict(_)));
    }
}
