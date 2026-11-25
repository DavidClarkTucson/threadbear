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

  # A link is input from outside the app: anything but a thread link under
  # the scheme (the phone's pairing link, say) does nothing at all.
  @nav.deeplink
  Scenario: A threadbear link that isn't to a thread does nothing
    When I open the thread "Morning brief"
    And the link "threadbear://pair?url=https%3A%2F%2Fx.convex.cloud&token=tb_1" comes from outside the app
    Then the open thread is "Morning brief"

  # Another app's "Start in Threadbear" button: the words go in the new
  # thread's box and wait there. The link could come from any page, so it
  # never sends by itself.
  @nav.deeplink @new-thread-links
  Scenario: A new-thread link fills the new thread's box and waits
    When I open the thread "Morning brief"
    And the link "threadbear://new?text=Review+the+PR&context=MACG-1234%0Ahttps%3A%2F%2Fexample.com" comes from outside the app
    Then the new-thread page is open
    And the new thread's box holds the lines "Review the PR |  | MACG-1234 | https://example.com"

  @nav.deeplink @new-thread-links
  Scenario: A new-thread link keeps what was already typed in the box
    Given I start a new thread
    And I type "my own words" in the composer
    When the link "threadbear://new?text=From+the+link" comes from outside the app
    Then the new thread's box holds the lines "From the link |  | my own words"

  @nav.deeplink @new-thread-links
  Scenario: A new-thread link starts in its project
    When the link "threadbear://new?text=Plan+it&project=p_3b1d9e20" comes from outside the app
    Then the new-thread page names the project "In Threadbear"

  # An experiment for now: with it off the link is left alone.
  @nav.deeplink
  Scenario: A new-thread link does nothing with its experiment off
    When I open the thread "Morning brief"
    And the link "threadbear://new?text=Review+the+PR" comes from outside the app
    Then the open thread is "Morning brief"
