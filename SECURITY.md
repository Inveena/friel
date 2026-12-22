# Security and private reporting

Security reports for the 0.5.4 Windows public beta and Mac source preview belong in the repository’s **Security → Advisories → Report a vulnerability** form. If the form is unavailable, email Inveena privately at [hello@inveena.com](mailto:hello@inveena.com). Never post a security report in public issues or pull requests.

Include the version, operating system, impact, and a minimal fictional case. Remove personal information, contracts, saved libraries, session information, credentials and private paths. Avoid screenshots of real work.

This is a single-user evaluation tool. Use a private account and keep work out of shared or synchronised locations. [Windows](windows/README.md#your-files) stores a separate local library. The [Mac build](QUICKSTART.md#keeping-your-work) keeps its data beside the app. Use a separate browser profile without extensions for evaluation. Inspect any files you export before sharing them. Closing the tab leaves the desktop app running. Quit the app when finished.

Only build trusted source. Review changes to build scripts and dependency pins before running them. The command-line Function Kit and the desktop app have different execution boundaries. Use trusted examples and fictional data throughout.
