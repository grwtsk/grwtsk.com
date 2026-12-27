# Railway setup without a private GitHub repository

The [repository settings](public-repository.mjs) identify the public source
for code, reviewed public records and non-sensitive Markdown signals. Keep
private mail, credentials and attachments out of Git. The ledger and admitted
archive use application-level AES-256-GCM encryption on a Railway volume.
That volume contains bounded message records and attachment metadata only.

## Setup

1. Verify the existing project `grwtsk-mail`, environment `production` and service
   `personal-correspondence`. Preserve any existing volume. For first setup, attach
   one at `/data`. Use one replica, disable sleeping and leave the website alone.
2. Set `STATE_BACKEND=volume`, `STATE_DIR=/data/correspondence` and
   `RAILWAY_RUN_UID=0`. Railway supplies `RAILWAY_VOLUME_MOUNT_PATH`. The entrypoint
   prepares the state subdirectory as root and drops privileges to `node`.
   The server refuses a missing mount or directory. Volume mode requires no
   state repository or state token.
3. Follow [.env.example](.env.example) for the 32-byte base64 `STATE_KEY_BASE64`,
   high-entropy `OPERATOR_TOKEN`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`,
   `OPENAI_API_KEY` and `OPENAI_MODEL`. Preserve the existing key for initialized
   storage. Keep `ENABLE_LIVE_SEND=false` and `AUTHORIZED_OFFICES_JSON=[]` during
   initial qualification. `ENABLE_AUTO_DRAFTS` and `ENABLE_AUTO_QUALITY` only
   prepare internal proposals.
4. Use a verified main commit, root `/source/communications`, the Dockerfile's
   default command, health check `/healthz` and port 8080. Generate the service's
   HTTPS domain. Preserve the verified mailbox and receiving domain. Follow
   [mail routing](PERSONAL-MAILBOX.md#mail-routing-and-configuration) for a new
   deployment and configure the signed webhook at `/webhooks/resend`.

## Signals

Edit source/communications/signals/approved.md through a reviewed repository change using signals.example.md. Only deliberately public, redacted and appropriate content belongs there. General preferences work across cases; case requests use opaque case IDs. Redeploy after changes. The deployment reads the bundled file with content hash and Railway deployment commit provenance when available. It does not treat public issue comments as instructions or recipient authorization. Public summaries must be reviewed before manually committing them as described in PUBLIC-RECORD.md.

## Recovery

SQLite persists the encrypted ledger and independent encrypted archive records in /data/correspondence/correspondence.sqlite. Transactions use BEGIN IMMEDIATE, full synchronization and rollback on mutation errors. The archive deduplicates provider IDs and paginates by date. Dates and opaque provider IDs remain database metadata. The existing ledger's 480 KB plaintext cap and body/attachment bounds remain. This is not an unbounded mailbox or immutable audit log.

Enable daily and weekly volume backups (optionally monthly). Preserve the encryption key separately. Test restoration before live delivery. Never wipe the volume or regenerate the key after initialization. Restoring a backup may roll back records of actual external sends; disable live delivery and reconcile provider history before any subsequent dispatch. Maintain appropriate independent protected backups. No GitHub state backup is configured. Switching storage backends requires explicit migration and reconciliation.

Synthetic CI does not qualify Railway permissions, mail transport, DNS or backups. Perform owned-address receipt, send, reply, replay, restart and restore tests before enabling delivery. No code automatically provisions a volume, credentials or a mailbox.

Official documentation: https://docs.railway.com/volumes and https://docs.railway.com/volumes/backups.
