# G-Flow Pro Guardrails

- Always confirm expected Flow credit spend with the user before passing a `confirmation_digest` to `flow_generate`.
- Never ask the user to paste their Gemini API key into chat; direct them to **G-Flow Pro Studio → Voice & Keys**, which verifies and saves it locally at mode `0600` via an app-only tool.
- Never attempt to automate login passwords or bypass CAPTCHA/verification gates; if Flow requires sign-in or verification, instruct the user to complete it in the visible Flow Chrome window and then resume via `flow_retry`.
