# Corpus attribution

The 20-paper seed corpus (`manifest.json`) consists of metadata and abstract text
served by the [arXiv API](https://export.arxiv.org/api/query) on 2026-12-04.

- arXiv is a permanent email identifier/preprint service; metadata and abstracts
  are redistributed here **with attribution and links** per paper (`url` field).
- Full-text PDFs are **never redistributed** (TDD D3/NFR-6): the corpus stores
  abstract-level text only (`fullText` = abstract) for offline demo/query use;
  real full text is acquired at run time through the crawl/extraction pipeline
  which respects arXiv ToS.
- Per-paper license: most arXiv papers are distributed under
  <https://info.arxiv.org/help/license/licenses.html> (non-exclusive license to
  arXiv or Creative Commons); the canonical per-paper statement lives at each
  paper's `url`.

Fetched by: seed pipeline, WO-001 (M0.4). Regenerate with the arXiv API
`id_list` in `manifest.json`.
