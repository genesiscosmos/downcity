# Changelog

User-visible changes prepared for release are listed under Unreleased. A released version and date are added only when its packages or website updates are published.

## Unreleased

### CLI

- Require Node.js 24.22.3 or later. An LTS release is recommended.
- Document project conversations with an explicit Work session, a new session selection, and a registered Workspace path.
- Clarify native sandbox support, reuse of an existing City host, separate model and infrastructure costs, and policy-dependent approval behavior.

### Website documentation

- Align the CLI quickstart, English and Chinese guides, and AI documentation index with the current commands and runtime requirements.
- Show executable CLI resource commands in the Features configuration preview.
- Update blog component mappings to distinguish Agent SDK execution, City workspaces and hosting, Powers, and Downtown services.
- Replace the contribution guide's outdated paths and commands with the current public repository layout, package checks, and community entry points.
- Provide a file-reading walkthrough with recorded-tool verification, and link the Examples page to the Agent product and Notes Power templates.
- Describe Marketplace submission review without exposing internal administration tools or promising a review time.

### Release validation

- The macOS arm64 CLI artifact was checked on Node.js 24.22.3 with isolated dependencies. Local Downtown sign-in, model selection, a new Work session, and one file-read tool invocation completed successfully.
- This check does not establish Linux support, Shell execution, write-approval behavior, or clean installation from the public registry for the unreleased package set.
