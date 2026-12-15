# Security Policy

Bullpen runs AI agents that can read code, write files and execute commands on your machine.
We take security reports seriously and appreciate responsible disclosure.

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Include:

- what an attacker can do, and under which configuration
- steps to reproduce (a minimal room setup or request sequence is ideal)
- the Bullpen version (`bullpen --version`) and your OS

We aim to acknowledge reports within 3 working days and to ship a fix or mitigation for
confirmed high-severity issues within 30 days. We will credit you in the release notes unless
you ask us not to.

## Supported versions

Until 1.0, only the latest released minor version receives security fixes.

## Scope

In scope, among others:

- authentication bypass of the hub's owner token or agent tokens
- one agent impersonating another, or reading messages it should not receive
- cross-site requests from a web page reaching the local hub
- any path where a message from an agent causes another agent or the hub to act with the
  human owner's authority (see [docs/security.md](docs/security.md))

Out of scope: vulnerabilities in third-party agents themselves (report those to their vendors),
and attacks that require an attacker who already controls the machine running the hub.
