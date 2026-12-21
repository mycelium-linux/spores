# boat UI API

Status tile reads `boat.list` plus plan headroom
(included hours remaining, warm node state, ephemeral count).
Scale/stop actions route through consent; the UI never holds the
API key. Errors render kind + detail + remediation verbatim.
