package com.mikerosoft.threadbear.kit

/**
 * A thread's access (its permissionMode), and the thread menu's switch for it
 * (the fork's: docs/protocol/fork.md, "Access from the phone"). phone:thread
 * says it only from a backend that takes a change, so none means no switch.
 */
enum class ThreadAccess(val wire: String, val title: String) {
    FULL("full", "Full access"),
    AUTO("auto", "Auto"),
    ASK("ask", "Ask before edits"),
    PLAN("plan", "Plan first");

    companion object {
        /** What the phone can switch to. Full access and Plan first are picked on a computer. */
        val CHOICES = listOf(AUTO, ASK)

        fun of(wire: String?): ThreadAccess? = entries.firstOrNull { it.wire == wire }

        /**
         * What the menu says: what it's being switched to only while that's on
         * its way or just done. Never after a time-out, as the backend drops a
         * change not taken in seconds, so what it had is what it has.
         */
        fun shown(had: ThreadAccess, entry: PendingCommands.Entry?): String {
            val to = of(entry?.value)
            return when {
                entry == null || to == null || !entry.state.locked -> "Access: ${had.title}"
                entry.state is PendingCommand.Done -> "Access: ${to.title}"
                else -> "Switching to ${to.title}…"
            }
        }

        /** What to say of a switch that ended other than done, or null. */
        fun trouble(state: PendingCommand): String? = when {
            state is PendingCommand.TimedOut && state.id == null -> state.timedOutNote
            state is PendingCommand.TimedOut && state.taken -> "Its machine hasn't said whether its access changed. Look again in a minute."
            state is PendingCommand.TimedOut -> "Its machine didn't pick that up, so its access is as it was. It may be asleep or offline."
            else -> state.failure("The runner couldn't change that thread's access.")
        }
    }
}
