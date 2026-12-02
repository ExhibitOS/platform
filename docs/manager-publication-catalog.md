# Local CMS publication selection for Manager

`GET /api/v1/tenants/:tenantId/studio/publications` returns selection metadata for existing published Studio revisions. It uses the existing session/tenant/origin request guard. Existing Studio roles remain admin, curator and artist; administrators can see the tenant's Studio publications, while curator/artist results are restricted to exhibitions they own. Deleted or non-Studio exhibitions and withdrawn publications are excluded. No publication, approval, account or access grant is created.

The response is newest first, limited to the existing publication-list bound of 100:

```json
{"items":[{"publicationId":"<uuid>","exhibitionId":"<uuid>","title":"<up to 256 characters>","revisionSha256":"<sha256>","publishedAt":"<ISO datetime>","status":"published"}]}
```

Draft content, private metadata, object keys, credentials, session cookies and CSRF tokens are not returned. A catalog item is a selection reference, not a new quality/rights approval: the existing exporter must still recheck the public publication, current rights, immutable revision and complete asset inventory when the user selects it.

## Existing export bridge to reuse

The consumer can select a publication ID and call the existing public `exportStaticPublication({origin,publicationId,runtimeRoot,output})` from `scripts/export-static-publication.mjs`. It already restricts its source to loopback, reads the anonymous published projection and public assets, refuses redirects, validates rights/revision/content hashes, checks the publication again before completion, and atomically writes the existing static artifact. Its stdout receipt's manifest hash should populate the existing Manager native SourcePin; export failure must leave the previous selection and existing output intact.

Manager currently selects an already-exported folder. Native catalog/login/export integration is not implemented by this API change. It must retain installation selection and use the existing authentication flow; browser session stores or private draft IndexedDB are not a source catalog. No new browser/native credential-sharing mechanism is implied.

## Packaging closure, not a standalone-script claim

Copying only the exporter is insufficient. The native exporter uses `apps/api/dist/oex-profile.js`, `cover-validation.js`, `approved-cover-projection.js` and, for the private editor's optional bench, `furnishing-assets.js`. These use the same source as the API and are emitted by its normal build. Their reachable dependencies include the spec and Studio contract packages, storage, validation and Viewer-variant workers, and their validator and image-processing assets. Preserve package metadata, schemas, dynamically loaded worker and codec assets, approved furnishing files and notices; import-graph discovery alone does not prove that all validation paths work. The reference demo uses the same sources compiled separately into `apps/api/dist-public-export`, without importing the full API distribution.

The separate static Viewer runtime must include only the exporter's existing allowlist: `static.html`, `THIRD_PARTY_NOTICES.txt`, `voice-pcm-worklet.js`, and allowed JS/CSS/WASM files under `assets/` and `basis/`. The unfiltered normal web distribution includes other files and is not an accepted runtime directory. Preserve the exact Platform release source, its license, and third-party notices, including the public Spec license. Use the original AGPL terms for releases before the explicit Apache-2.0 transition. No private operations/Capture source or local key/data directory belongs in this package.

Before claiming the native bridge complete, reuse the existing exporter corruption/withdrawal/atomic-preservation tests and run a packaged synthetic export with dependencies resolved from the package itself. This API's focused tests cover safe metadata projection, the existing SQL tenant/owner/state predicates, non-Studio denial, and unauthenticated/foreign-origin route rejection. They do not substitute for an actual PostgreSQL/native Manager integration test.
