# plan-poker

## 0.1.0

Initial release.

- Adds the Planning poker room type. A project admin creates a poker room in a workspace and members open it.
- A room lists its active and completed sessions. Any member opens a session with a title and a Fibonacci, T-shirt or custom deck and becomes its moderator.
- Participants sit at a shared table as voters or observers. A card lands face down when someone votes and turns over on reveal. The moderator records the estimate, votes again or skips the item, and manages the items and the participants' roles.
- Sessions are stored on the server and shared live: everyone who can see a poker room sees the same sessions, and joins, items, votes and reveals appear without a reload. Nobody receives another member's card before reveal. Members are shown with their name and profile photo.
- Each session has its own link, the room URL with `?session=<id>`. A reload keeps the open session, the browser's back and forward buttons move between the list and sessions, and a copied link opens the same session for any member who can see the room. A link to a session that does not exist in the room shows "Session not found" with a way back to the list.
- The plugin requires abinest 0.2.0 or later. It applies its database migration when it starts.
