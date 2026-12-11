## 2026-12-09

### Match records disk cap: fall back to 4 KiB blocks when `st.blocks` is 0 on Windows

- `server/records.js` `diskBytes()` now falls back to 4 KiB rounding whenever `st.blocks` is not positive (`st.blocks > 0`), fixing NTFS MFT-resident small files on Windows (where libuv reports `st.blocks === 0`) being counted as 0 bytes and skipped by `RecordStore.prune()`.

Kind: internal

Server cost: none
