# ExhibitOS Platform agent guide

## 작업 전 필수 확인

- 최신 사용자 지시와 이번 작업의 범위·승인을 확인한다.
- 총괄은 준비를 확인하고 지정 담당자에게 넘긴다. 인수한 담당자가 빌드·GUI·검증의 첫 실행을 맡는다.
- 공유 파일은 한 명만 수정한다. 공유 앱·프로필·기기·빌드 자원은 기존 담당의 인계와 잠금을 따른다.
- 유효한 검증 결과를 재사용하고, 이번 변경과 실제 위험에 필요한 검사만 한다.
- 결과와 다음 담당을 기존 이슈에 남긴다. 작업이 끝나면 자원을 반환하고 재생성 가능한 임시 산출물을 정리한다.

## Scope

This repository owns Studio, CMS, Viewer, Runtime, HTTP API, and realtime services.
Public format contracts belong to ExhibitOS/spec. Manager lifecycle clients and
deployment adapters belong to their respective repositories.

## Work rules

- Read the repository README and relevant architecture decisions before changing code.
- Preserve existing user changes. Work on `codex/<task>` branches and report the
  commit or pull request with actual validation results.
- Keep builds independent of private Capture implementations and operations.
  Do not add private submodules, private package dependencies, or CI checkouts.
- Use synthetic or explicitly redistributable fixtures. Never commit original
  artwork, Capture datasets, access tokens, signing keys, or local credentials.
- Keep changes aligned with the assigned task. Do not describe plans or
  scaffolding as completed product features.
- Implement and verify authorization on the server when adding protected
  resources; hiding client controls does not enforce permissions.
- Use Node24.21.0/npm11.19.0 (`.nvmrc`), `npm ci`, `npm run check`, and
  `npm run test:e2e` as documented in README. Report actual results and limits.
  Hosted CI remains gated on verified billing; do not enable automatic triggers
  or dispatch paid/unknown-quota runs without resolving that gate.

## Licensing

Apply Apache-2.0 to eligible Platform-owned code and public documentation from
the first Platform release that explicitly declares the transition. Follow
[LICENSES/README.md](LICENSES/README.md) for previous releases, assets, and
third-party material. When adding bundled browser implementations, update
`scripts/write-notices.mjs` and verify the production notices artifact.

## Handoff

Record changed behavior, why it changed, checks and their results, known
limitations, and compatibility impact. Implementation coordination records live
in operations; product builds must not depend on those records.


## First-release scope decision, 2026-10-15

The user replaced the previous broad first-release and iPhone-final processing direction. First release: iPhone Capture originals/optional reduced check → Mac Swift RealityKit final Processing → Mac Studio/CMS publication; Mac Manager lifecycle/recovery. Viewer implementation targets Safari/Chrome, officially qualified on macOS/iOS only after actual tests. Windows/Linux Chrome remain compatibility candidates; native apps, Android Capture, iPhone final/Node reconstruction, general multi-cloud deployment, XR/Federation and advanced institutional integration are deferred. Reuse existing Node contract/output/backup tools. Preserve all prior source/results/raw data/keys/backups. Do not reinstate deferred scope as a first-release gate without another user request.

## First-release deployment decision, 2026-10-17

Cloudflare Pages static exhibitions with optional Render Node/Realtime and Render Postgres replace Ubuntu/Railway as the first required public deployment. Static only requires Cloudflare alone. No third hosting/storage provider or paid upgrade is implied. Preserve existing implementations and recovery requirements; report real provider deployment separately from local/mocked validation. See docs/pages-render.md.
