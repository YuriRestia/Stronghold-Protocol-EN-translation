## 2026-12-12

### The release scripts know the Mac

- A server's administrator password is kept in the Mac's login Keychain, as Windows keeps it encrypted: typed once. Linux still asks each run.
- The art upload can't carry a Mac's own files (`._name`, `.DS_Store`): its tar is told not to pack them, and the release stops if one is in the list, on any system.
- The release and deploy commands also start when the folder is reached through a link. Before: they ended at once without a word.

Kind: internal

Server cost: none (release tooling only)
