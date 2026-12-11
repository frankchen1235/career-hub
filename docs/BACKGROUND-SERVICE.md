# Run Career Hub at login

The macOS edition can run without an open Terminal. It uses a per-user LaunchAgent named `com.careerhub.public`, separate from a personal Career Desk service. It starts when you sign in to the Mac and restarts after an unexpected exit. It does not run while the Mac is shut down or asleep, or before you sign in.

Finish the data-folder step of the welcome guide first. Then open **Settings → Run Career Hub at login**. The card shows whether the current program, Node executable, data folder and port match the registered service, and whether the responding backend is actually running in the background. Registration alone is not reported as a running background service.

## Enable once

1. Copy **Enable login startup** from Settings and run it in Terminal. The generated command binds the current program, Node executable, selected data directory and port, including paths containing spaces.
2. Wait for **Career Hub background service installed and verified successfully**.
3. Return to Settings and click **Check status**. It should show **Running in the background**.
4. Close Terminal. Keep using the local URL shown in Settings; the service starts again after your next Mac sign-in.

Alternatively, double-click `Install-CareerHub-Service.command` in the downloaded project, or run `npm run service:install` from the program directory. The installer builds the current UI, verifies any existing listener before stopping it, registers the service, and checks both launchd registration and actual application health before reporting success. It never stops an unrelated personal instance.

The webpage only reads status and displays commands. It does not install software or change login settings by itself. macOS may ask you to allow background access to the program folder.

## After an update

Use **Manage the background service → Rebuild and restart after updates** in Settings, or `npm run service:restart`. Merely editing source files does not replace the code already loaded by the backend.

Keep the program and data directories in place. If the program or Node executable moves, review the existing service and reinstall it from the new location. A service belonging to a different installation is flagged for review rather than treated as this workspace's service.

Use the status/uninstall commands in Settings or `npm run service:status` / `npm run service:uninstall`. Uninstalling disables login startup and retains applications, PDFs and the rest of your data. Logs and the installation receipt stay in the selected user data directory.

The optional installer currently supports macOS. Windows/Linux users can run the foreground server with `npm start`; background installation on those systems is not provided by this guide.
