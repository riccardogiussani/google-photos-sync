# GooglePhotos Sync Privacy Policy

GooglePhotos Sync copies Google Photos albums to a folder you choose on your Windows computer.

The extension uses your existing Google Photos session to read album information, media metadata, and the files you choose to synchronize. It sends the requests needed to perform this work to Google. The Windows host saves the files to your chosen folder. Temporary ZIP files are removed after successful extraction. An archive can remain on disk if extraction fails.

The extension stores synchronization receipts locally in the browser. Receipts contain local paths, media identifiers, filenames, and file hashes so future runs can recognize files. The Windows host stores the destination setting under `%LOCALAPPDATA%\GooglePhotosSync`.

The project has no developer-operated service for collecting photos or account data and does not send analytics or sell user data. The extension relies on your browser to authenticate with Google and does not ask for your Google password.

You can remove the browser extension to remove its local browser data. Your downloaded photos stay in the folder you chose. You can remove the host’s configuration from Windows separately.

For privacy questions, [contact the maintainer through the project repository](https://github.com/riccardogiussani/google-photos-sync).
