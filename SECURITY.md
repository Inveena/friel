# Security and private reporting

Security reports for the current 0.5.4 developer preview belong in the repository’s **Security → Advisories → Report a vulnerability** form. If the form is unavailable, email Inveena privately at [hello@inveena.com](mailto:hello@inveena.com). Never post a security report in public issues or pull requests.

Include the version, operating system, impact, and a minimal fictional case. Remove personal information, contracts, saved libraries, session information, credentials and private paths. Avoid screenshots of real work.

This is a single-user evaluation tool. Keep the app and its adjacent data folder in a private writable directory outside shared or synchronised locations. Use a separate browser profile without extensions for evaluation. Inspect any files you export before sharing them. Closing the tab leaves the desktop app running. Quit the app when finished.

Only build trusted source. Review changes to build scripts and dependency pins before running them. The command-line Function Kit and the desktop app have different execution boundaries. Use trusted examples and fictional data throughout.
