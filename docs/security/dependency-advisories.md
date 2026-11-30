# Backend dependency advisories (pip-audit, 30 Nov 2026)

| Package | Was | Now | Advisories | Notes |
|---|---|---|---|---|
| pypdf | 5.1.0 | 6.21.4 | 103 fixed (CVE-2026-57204 … CVE-2026-119209) | Used only by KB PDF import (`app/services/kb_import.py`, `PdfReader`). API unchanged; `tests/test_kb_csv_pdf.py` passes. |
| Pillow | 12.3.0 | 13.0.0 | 42 fixed (PYSEC-2026-4326 …) | Used by avatar validation (`app/services/avatar_image.py`). Avatar tests pass. |
| python-jose | 3.5.0 | 3.5.0 | PYSEC-2026-4298, **no fixed release** | Mitigated: our own tokens are decoded with an explicit `algorithms=["HS256"]` (`app/core/security.py`) and Google ID tokens with `algorithms=["RS256"]` and a fixed audience (`app/services/google_identity.py`). |
| ecdsa | 0.19.2 | 0.19.2 | PYSEC-2026-1325, **no fixed release** | Pulled in by python-jose only; we sign and verify no ECDSA keys. |

`pip-audit -r backend/requirements.txt` after this change: 3 findings, all in the two no-fix packages above.

## Proposed follow-up: python-jose → PyJWT

Not done here because it touches sign-in for every user and Google sign-in.

1. Add `PyJWT[crypto]` and keep `python-jose` for one release.
2. `app/core/security.py`: `jwt.encode/decode` map 1:1 (`jwt.decode(token, key, algorithms=["HS256"])`); catch `jwt.PyJWTError` instead of `jose.JWTError`. Tokens are plain HS256 JWTs, so tokens issued before the switch stay valid; no forced sign-out.
3. `app/services/google_identity.py`: replace the JWKS handling with `jwt.PyJWKClient("https://www.googleapis.com/oauth2/v3/certs")` and `jwt.decode(..., algorithms=["RS256"], audience=client_id, issuer=[...])`, keeping the `email_verified` and expiry checks; the existing 9 forged-token tests cover it.
4. Remove `python-jose` (and with it `ecdsa`, `rsa`, `pyasn1`) once CI is green and one production deploy has run.
