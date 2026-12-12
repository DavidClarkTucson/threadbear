Feature: Links into the app from outside
  As someone whose agents work in my browser too
  I want BrowserBear's Open thread pill on an agent's tab to bring its thread up here
  So I go straight from the tab to the thread that's driving it

  Background:
    Given the app is connected to a runner with the demo threads

  @nav.deeplink
  Scenario: A threadbear link opens its thread
    When a threadbear link to "Morning brief" comes from outside the app
    Then the open thread is "Morning brief"

  @nav.deeplink
  Scenario: A threadbear link shows its thread in the Inbox view, whatever view was showing
    Given I click "Projects" in the activity bar
    When a threadbear link to "Rename the Settings tabs" comes from outside the app
    Then the sidebar shows the "inbox" view
    And the open thread is "Rename the Settings tabs"

  @nav.deeplink @remote-threads
  Scenario: A threadbear link opens another Mac's thread too
    When a threadbear link to "Check the photo library backup" comes from outside the app
    Then the open thread is "Check the photo library backup"

  # The Swift app is frozen, so it never gets settings links (AGENTS.md).
  @nav.deeplink @settings.window
  Scenario: A threadbear settings link opens Settings on General
    When I open Settings on "models"
    And the link "threadbear://settings" comes from outside the app
    Then Settings shows "general"

  @nav.deeplink @settings.window
  Scenario: A threadbear settings link opens the section it names
    When the link "threadbear://settings/models" comes from outside the app
    Then Settings shows "models"

  @nav.deeplink @settings.window
  Scenario: A settings link in a reply opens Settings too
    When I open the thread "Morning brief"
    And a reply linking "the settings" to "threadbear://settings/models" streams in
    And I click the link "the settings"
    Then Settings shows "models"

  @nav.deeplink @settings.window
  Scenario: A pinned settings link opens Settings too
    When I open the thread "Morning brief"
    And the agent pins the link "threadbear://settings/models" as "the settings"
    And I click the highlight "the settings"
    Then Settings shows "models"

  # A link is input from outside the app: anything but a thread, new-thread,
  # settings or sign-in link under the scheme (the phone's pairing link, say)
  # does nothing at all.
  @nav.deeplink
  Scenario: A threadbear link the app doesn't open does nothing
    When I open the thread "Morning brief"
    And the link "threadbear://pair?url=https%3A%2F%2Fx.convex.cloud&token=tb_1" comes from outside the app
    Then the open thread is "Morning brief"

  # Another app's "Start in Threadbear" button: the words go in the new
  # thread's box and wait there. The link could come from any page, so it
  # never sends by itself.
  @nav.deeplink
  Scenario: A new-thread link fills the new thread's box and waits
    When I open the thread "Morning brief"
    And the link "threadbear://new?text=Review+the+PR&context=MACG-1234%0Ahttps%3A%2F%2Fexample.com" comes from outside the app
    Then the new-thread page is open
    And the new thread's box holds the lines "Review the PR |  | MACG-1234 | https://example.com"

  @nav.deeplink
  Scenario: A new-thread link keeps what was already typed in the box
    Given I start a new thread
    And I type "my own words" in the composer
    When the link "threadbear://new?text=From+the+link" comes from outside the app
    Then the new thread's box holds the lines "From the link |  | my own words"

  @nav.deeplink
  Scenario: A new-thread link starts in its project
    When the link "threadbear://new?text=Plan+it&project=p_3b1d9e20" comes from outside the app
    Then the new-thread page names the project "In Threadbear"

  @nav.deeplink
  Scenario: A sign-in link opens the approval modal and Approve opens the private page signed in
    When the link "threadbear://sign-in?page=8fd09e30f5903a93471048c1c6c32d33" comes from outside the app
    Then the browser sign-in modal is open
    When I click the browser sign-in modal's "Approve" button
    Then the browser sign-in modal is closed
    And the browser opened a sign-in link for "/a/8fd09e30f5903a93471048c1c6c32d33"

  @nav.deeplink
  Scenario: Cancelling the sign-in modal opens nothing and a second link reopens it
    When the link "threadbear://sign-in?page=8fd09e30f5903a93471048c1c6c32d33" comes from outside the app
    Then the browser sign-in modal is open
    When I click the browser sign-in modal's "Cancel" button
    Then the browser sign-in modal is closed
    And no sign-in link was opened
    When the link "threadbear://sign-in?page=8fd09e30f5903a93471048c1c6c32d33" comes from outside the app
    Then the browser sign-in modal is open

  @nav.deeplink
  Scenario: Copy link in the sign-in modal copies the one-use link
    When the link "threadbear://sign-in?page=8fd09e30f5903a93471048c1c6c32d33&owner=1" comes from outside the app
    Then the browser sign-in modal is open
    When I click the browser sign-in modal's "Copy link" button
    Then the clipboard holds a sign-in link for "/a/8fd09e30f5903a93471048c1c6c32d33?owner=1"
