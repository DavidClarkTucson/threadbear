Set up Google Drive, Docs and Sheets for my agents.

(From Threadbear: the user clicked Set up with an agent beside {{title}} in Settings > Connectors. Google lets agents in only through an OAuth client the user makes in their own Google Cloud project. One client and one sign-in cover Drive, Docs and Sheets. They may never have used Google Cloud: keep each step to what they click, in plain words, one step at a time. They do every step on Google's side themselves. If Google's pages differ from this, follow https://developers.google.com/workspace/guides/configure-mcp-servers.)

First say what they're allowing: agents can read every file in their Drive, and can change only files made through this connection. Threadbear's rules block sharing, trashing and changing who has access.

1. Make a project just for this, signed in as the account whose Drive it is: https://console.cloud.google.com/projectcreate
2. In that project, turn on the six APIs: https://console.cloud.google.com/flows/enableapi?apiid=drive.googleapis.com,drivemcp.googleapis.com,docs.googleapis.com,docsmcp.googleapis.com,sheets.googleapis.com,sheetsmcp.googleapis.com
3. Set up the consent screen: https://console.cloud.google.com/auth/overview
   Audience: Internal if Google offers it (a Workspace account), so only their own organisation can sign in and the sign-in isn't cut off after a week. With External they must publish the app (In production) under Audience: left in Testing, Google ends the sign-in after 7 days.
   Under Data Access add exactly these two scopes:
   https://www.googleapis.com/auth/drive.readonly
   https://www.googleapis.com/auth/drive.file
4. Make the client: https://console.cloud.google.com/auth/clients/create
   Application type Web application. Tick "Use this client for an AI-powered agent" (Google refuses these tools without it). Under Authorized redirect URIs add {{redirect}}
   Google shows the Client ID and Client Secret once it's made. Ask for each with ask_secret ("Google Client ID", "Google Client Secret"). Never read, print, echo or copy the secret.
5. Save them with the two files ask_secret gave you:
   tb rpc connectors.saveClient '{"id":"{{id}}","clientIdFile":"<Client ID file>","secretFile":"<Client Secret file>"}'
   That adds all three services. If tb says this needs the user's OK, ask them to switch this thread to Auto or Full access, then run it again. If it says an answer has gone or doesn't look right, ask for that one again.
6. Sign in once, which covers all three: they click Connect beside {{title}} in Settings > Connectors, then Allow, leaving every box ticked.
   If this runner has no browser (a server), Connect can't open the page there. From a computer with a browser, they run `ssh -L 8796:127.0.0.1:8796 <this runner>` with the port in {{redirect}} (if the runner is in a container that doesn't publish that port, the forward must end inside the container, through `docker exec`), then on the runner:
   tb rpc connectors.configure '{"action":"link","id":"{{id}}"}'
   and open the signInUrl it prints in that computer's browser within two minutes. It works once. Only they can run it: it's refused from a thread. Never put the port on a public address or tunnel.
7. Check all three (gdrive, gdocs, gsheets):
   tb rpc connectors.serviceStatus '{"id":"gdrive"}'
   "connected" means it worked. "signed_out" means they haven't allowed it yet, or left a box unticked: say what the message says.
8. Tell them it's done: new threads have the tools. Changing a file the connection didn't make is refused by Google, and that's the limit they chose, not a fault.
