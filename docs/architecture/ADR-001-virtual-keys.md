# ADR-001: BurnBrake-Issued Virtual Proxy Keys & Server-Side Credential Custody

- **Status:** Accepted
- **Date:** 2026-12-18

## Context
Previously, callers passed raw OpenAI/Anthropic/Gemini API keys in `Authorization: Bearer ...` and self-reported `X-Agent-ID`. Any caller could spoof another agent's `X-Agent-ID` or reuse the raw provider key directly outside BurnBrake for unauthorized workloads.

## Decision
BurnBrake issues **Virtual Keys** (`bb_live_<random>`) bound immutably to a specific `agent_id` and an encrypted `Upstream Credential` stored server-side.
- Raw virtual keys are returned **once** at creation; only a SHA-256 hash and display prefix (`bb_live_xxxx...`) are persisted.
- Upstream provider keys are encrypted at rest with an application master key (`BURNBRAKE_ENCRYPTION_KEY`) and decrypted only in memory for approved calls.
- Proxy authentication resolves `agent_id` strictly from the Virtual Key rather than trusting caller-supplied `X-Agent-ID` headers.
- Keys can be rotated or revoked immediately from the Control Center without touching upstream provider consoles.

## Consequences
- Eliminates agent identity spoofing and prevents off-proxy key abuse.
- Requires operators to configure `BURNBRAKE_ENCRYPTION_KEY` in deployment environments.
