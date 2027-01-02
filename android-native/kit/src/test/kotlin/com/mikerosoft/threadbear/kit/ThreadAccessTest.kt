package com.mikerosoft.threadbear.kit

import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

class ThreadAccessTest {
    private fun shown(state: PendingCommand) = ThreadAccess.shown(ThreadAccess.ASK, PendingCommands.Entry(state, "auto"))

    @Test fun onlyAutoAndAskCanBePickedHere() {
        assertEquals(listOf(ThreadAccess.AUTO, ThreadAccess.ASK), ThreadAccess.CHOICES)
        assertEquals("""{"permissionMode":"auto"}""", ThreadChange.Access(ThreadAccess.AUTO).json.toString())
    }

    @Test fun theMenuSaysWhatItHasAndNeverASwitchThatMayNotHaveHappened() {
        assertEquals("Access: Ask before edits", ThreadAccess.shown(ThreadAccess.ASK, null))
        assertEquals("Switching to Auto…", shown(PendingCommand.Sending(0)))
        assertEquals("Switching to Auto…", shown(PendingCommand.Queued("c", 0)))
        assertEquals("Switching to Auto…", shown(PendingCommand.Taken("c", 0)))
        assertEquals("Access: Auto", shown(PendingCommand.Done("c", null)))
        assertEquals("Access: Ask before edits", shown(PendingCommand.Failed("c", "no")))
        assertEquals("Access: Ask before edits", shown(PendingCommand.TimedOut("c", false)))
        assertEquals("Access: Ask before edits", shown(PendingCommand.TimedOut("c", true)))
    }

    @Test fun aSwitchThatDidntHappenIsSaid() {
        assertNull(ThreadAccess.trouble(PendingCommand.Done("c", null)))
        assertEquals("as it was", ThreadAccess.trouble(PendingCommand.Failed("c", "as it was")))
        assertContains(ThreadAccess.trouble(PendingCommand.TimedOut("c", false))!!, "as it was")
        assertContains(ThreadAccess.trouble(PendingCommand.TimedOut("c", true))!!, "hasn't said")
    }

    @Test fun aThreadSaysItsAccessOnlyFromABackendThatTakesAChange() {
        val row = """{"threadId":"t","runnerId":"r","title":"T","cwd":"/","accountId":"a","provider":"claude","status":"idle","needsYou":false,"unread":false,"preview":"","lastActivityAt":"2027-01-01T00:00:00.000Z"}"""
        fun read(extra: String) = ThreadDetail.read(Json.parseToJsonElement("""{"thread":$row,"messages":[]$extra}""").jsonObject).access
        assertEquals(ThreadAccess.ASK, read(""","access":"ask""""))
        assertNull(read(""))
        assertNull(read(""","access":"root""""))
    }
}
