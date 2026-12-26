# Friel Community 1.0.0 for Mac

Build 37 requires Apple silicon and targets macOS 27.2 or later. Testing took place on macOS 27.3.1. Native use on 27.2 remains unverified. The app includes the local tools for testing and generating Rune. Use fictional data only.

1. Quit any open copy of Friel Community. Before upgrading, preserve the previous app and make a verified offline copy of its entire **Friel Community Data** folder.
2. [Download the ZIP](https://github.com/Inveena/friel/releases/download/v1.0.0/Friel-Community-1.0.0-macOS-arm64.zip). If the ZIP is in Downloads, run `shasum -a 256 ~/Downloads/Friel-Community-1.0.0-macOS-arm64.zip` in Terminal. Compare the full result with `6bb9ef9b1bfce477eb012cb55fb7680a3456688dc73b7f56439e89f9158611dd` in [SHA256SUMS.txt](https://github.com/Inveena/friel/releases/download/v1.0.0/SHA256SUMS.txt). Stop if the digest differs.
3. Expand the ZIP. In Finder, create a new, private, writable folder in your home folder outside shared and cloud-synchronised locations. Move the new app there before opening it. Do not replace or merge files. The app keeps **Friel Community Data** beside itself.
4. Double-click the app. It is signed by Inveena Limited and notarised by Apple. If macOS blocks it or reports damage, stop. Keep security settings enabled.
5. Try the fictional example in the included **Retest Build 37.md** guide. Use **Quit Friel Community** when finished. Closing the window alone leaves it running.

## Recovery

Keep libraries separate. Quit the app before backing up or restoring a library. To return to the previous version, use that version with its original library or its matching offline backup in a separate folder. Never open an upgraded library with an older app. Keep new work separately. To uninstall, move only the app to the Trash and keep the data folder.
