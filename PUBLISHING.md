# Publishing & Release Guide (`prefreeze`)

This guide walks through pushing `prefreeze` to GitHub, publishing the global npm package (`npm i -g prefreeze`), packaging/publishing the VS Code extension (`.vsix` + Marketplace), and tagging the GitHub Action (`ekenesecurity/prefreeze@v1`).

---

## 1. Local Pre-Release Verification

Run these commands inside the `prefreeze/` directory before your first commit or publish:

```bash
# 1. Install devDependencies, typecheck, build, and run all unit & CLI tests
npm install
npm run typecheck
npm test

# 2. Verify exactly what files will be uploaded to npm (should only contain dist/, action.yml, docs, LICENSE)
npm run pack:check

# 3. Test the global `prefreeze` command locally BEFORE publishing to npm
npm link
which prefreeze
prefreeze --version
prefreeze --fast /path/to/a/foundry-repo
# When done testing the symlink:
npm unlink -g prefreeze
```

### Verify Package Name Availability on npm

```bash
npm view prefreeze
```

- If npm responds `404 Not Found`, the unscoped name **`prefreeze`** is available and users can install directly with `npm i -g prefreeze`.
- If `prefreeze` is already taken on npm, update `"name"` in `package.json` to `"@ekenesecurity/prefreeze"` while keeping `"bin": { "prefreeze": "./dist/cli/index.js" }`—users then install via `npm i -g @ekenesecurity/prefreeze` and still run `prefreeze` in their terminal.

---

## 2. Package & Test the VS Code Extension (`.vsix`)

```bash
cd vscode-extension
npm install
npm run package
```

This runs `tsc --noEmit`, bundles `src/extension.ts` + `../src/core/*` via `esbuild` into `dist/extension.js`, and creates **`prefreeze-vscode-1.0.0.vsix`** (containing only `dist/extension.js`, `package.json`, `media/icon.png`, `README.md`, `CHANGELOG.md`, and `LICENSE`).

Install and test it immediately in your local VS Code:

```bash
code --install-extension prefreeze-vscode-1.0.0.vsix --force
```

Restart or reload VS Code (`Cmd+Shift+P` -> `Developer: Reload Window`), open any Foundry or Hardhat project, and click the **Prefreeze** shield icon in the Activity Bar.

---

## 3. Push to GitHub (Full Git Workflow)

Create a new public repository named **`prefreeze`** under your GitHub account (`https://github.com/ekenesecurity/evm-audit-readiness-kit`) without initializing a README or license (we already have them), then run from the `prefreeze/` root:

```bash
git init -b main
git add .
git status   # Confirm no node_modules/, dist/, .vsix, .env, or prefreeze-output.md are staged
git commit -m "feat: initial v1.0.0 release of prefreeze (CLI, GitHub Action, VS Code extension)"

git remote add origin https://github.com/ekenesecurity/evm-audit-readiness-kit.git
git push -u origin main
```

Watch the **CI** workflow (`.github/workflows/ci.yml`) turn green on Node 22 & 24 in GitHub Actions.

---

## 4. Publish to npm (`npm i -g prefreeze`)

### Option A — Automated Release with npm Provenance (Recommended)

1. Log in to [npmjs.com](https://www.npmjs.com/) -> **Access Tokens** -> **Generate New Token (Granular Access Token)** with **Read and write** permission for packages.
2. In your GitHub repo: **Settings -> Secrets and variables -> Actions -> New repository secret**:
   - Name: `NPM_TOKEN`
   - Value: your npm token
3. Push a version tag to trigger `.github/workflows/release.yml` (which runs tests, publishes to npm with `--provenance`, builds the `.vsix`, and creates a GitHub Release with the `.vsix` attached):

```bash
git tag -a v1.0.0 -m "Release v1.0.0"
git push origin v1.0.0
```

### Option B — Manual One-Time Publish from Your Terminal

```bash
npm login
npm publish --access public
```

Verify global installation right after publishing:

```bash
npm install -g prefreeze
prefreeze --version
```

---

## 5. Expose the Floating `@v1` Tag for the GitHub Action

Protocol teams reference GitHub Actions by major version (`uses: ekenesecurity/prefreeze@v1`). After pushing `v1.0.0`, point the `v1` tag at the same commit:

```bash
git tag -fa v1 -m "Update v1 tag to v1.0.0"
git push origin v1 --force
```

*(Whenever you later release `v1.0.1` or `v1.1.0`, re-run those two lines so `@v1` users automatically pick up non-breaking updates.)*

---

## 6. Publish the VS Code Extension to the VS Code Marketplace (Optional)

Anyone can already install `prefreeze-vscode-1.0.0.vsix` from your GitHub Releases page. To also list it inside VS Code's built-in Extensions search:

1. Create a free publisher account (`ekenesecurity`) on the [Visual Studio Marketplace Publisher Portal](https://marketplace.visualstudio.com/manage) using a Microsoft account / Azure DevOps organization.
2. Generate an Azure DevOps **Personal Access Token (PAT)** with scope **Marketplace -> Manage** (and organization set to **All accessible organizations**).
3. Publish from terminal:

```bash
cd vscode-extension
npx vsce login ekenesecurity
npx vsce publish --packagePath prefreeze-vscode-1.0.0.vsix
```

4. *(Optional)* Add that PAT as a GitHub Actions secret named **`VSCE_PAT`** so future `git push origin v1.x.x` tags automatically publish the updated VS Code extension too.

---

## 7. Future Version Bumps Checklist

When shipping `v1.0.1` or `v1.1.0`:
1. Update `"version"` in both `package.json` and `vscode-extension/package.json` (and update `KIT_VERSION` in `src/core/engine.ts` + `install:local` version in `vscode-extension/package.json`).
2. Add release notes to `CHANGELOG.md` and `vscode-extension/CHANGELOG.md`.
3. Commit, push `main`, push `v1.x.x`, and update the floating `v1` tag:

```bash
git add .
git commit -m "chore(release): v1.0.1"
git push origin main
git tag -a v1.0.1 -m "Release v1.0.1"
git push origin v1.0.1
git tag -fa v1 -m "Update v1 tag to v1.0.1"
git push origin v1 --force
```
