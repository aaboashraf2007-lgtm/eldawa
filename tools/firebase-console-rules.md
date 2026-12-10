# Deploying Firestore rules for eldawa-a8967 from the cloud browser

No firebase CLI or credential exists in this workspace, so rules are published through the
Firebase console. Findings from tonight:

- Direct navigation to `/firestore/databases/-default-/rules` redirects to `/overview`. The
  console is a single-page app, so you have to move inside it.
- Working path:
  1. open the project (signed-in session, config-b, account aaboashraf2007@gmail.com)
  2. click the element whose exact text is `Firestore`, wait ~5 s
     -> `/firestore/databases/-default-/data/~2Fusers`
  3. click the element whose exact text is `Rules`, wait ~6 s
     -> `/firestore/databases/-default-/security/rules`
- On that page the rules editor is NOT in the main document (no `.CodeMirror`, no `monaco`,
  no `textarea`, no `pre`). It lives in an iframe: list the frames, probe each for the editor,
  then drive it with `--frame-id` (execute-js / click / type with refs from a scoped read).
- The Publish button is on the same page and asks for confirmation.

Pending deploy: the `searches/{medId}` block in `firestore.rules` (read true, create count==1,
update count+1, delete false), inserted above the admins block with the deny-all fallback
untouched.
