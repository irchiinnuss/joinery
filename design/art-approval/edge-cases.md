# Asked for approval, with no working button: the cases

The user's report: "sometimes there is no Approve button on art but it asks for approval".
Each case below was found in the code or in Yard Day's chats (read only; chat
20261206-145044-615964 shows cases 1, 2 and 5). Every case has a test that failed before the fix.

Test files:
- e2e: `app/tests/e2e/art-approval.spec.ts`
- phone browser suite: `tests/remote_ui/suite.mjs`
- phone page tests: `tests/remote_page/state.test.mjs`
- pytest: `tests/test_art_approval_anywhere.py`, `tests/test_origin_record.py`, `tests/test_remote_server.py`, `tests/test_remote_actions.py`

## The look (art bible)

| # | Case | What the user saw | Now shows | Test |
|---|---|---|---|---|
| 1 | A change that edits `art/bible.md` is waiting (the agent's row edit, or a `/setup` reference import still in review). The asset gate judges the change's bible. | The gate said "approve the look". `/art` showed the approved file on disk, so the only button was Close. The edit was dropped with the stage. | The gate keeps the edit as a held change of its own. `/art`, the card and the phone show the change's version: why it waits ("Journeyman's change edits the look"), the diff, and **Approve and keep**. Approving accepts the kept edit, and the held request goes again. | `test_a_change_that_edits_the_look_is_what_art_shows_and_approves`, `test_a_reference_import_waiting_in_review_is_found_too`, `test_the_gate_keeps_the_agents_look_edit_for_approve_and_keep`; e2e "a change that edits the look" |
| 2 | The agent says it in its own words ("Approve the look … in /art") after reading `art_direction`, with no `art_gate` event. | Words only, no button. | A card ("Approve the look first" → Review the look), but only while the look really waits (`list_transactions`' `art_bible`). Same on the phone ("Review and approve"). | e2e "the agent asks in its own words", "words about approval with the look already approved show no card"; phone "look: Journeyman asking in words offers the same Approve" |
| 3 | A to-do's step stopped at the gate, and its stop notice carries the gate's words. | Notice only. | The card. | e2e "a to-do's stop notice carries the gate's words" |
| 4 | The bible has open required sections (Lighting etc.). | Approve look was disabled ("Fill the open sections first"), so re-approving after an edit was impossible. | **Approve with open sections** (sends `allowOpen`). Template placeholders (`{{…}}`) still can't be approved. | e2e "open sections"; `test_open_sections_are_approved_only_when_the_user_says_so`; phone "look: Review and approve shows why and what changed" |
| 5 | A change that saves an unapproved draft of the look is accepted (`file_decision` with `art_review`: "Draft of the look saved…"). | Words only. | The card, with nothing held. | e2e "accepting a change that edits the bible asks with a card" |
| 6 | A reopened chat, or the project opened fresh, whose last turn asked for approval. The held gate only lived in memory. | Nothing. | The card at once: the chat's words are checked against the look's status, which is read when the project or chat opens. | e2e "a reopened chat that asked for approval shows the card at once" |
| 7 | Never approved. | Approve was there, but there was no reason and no diff. | "Not approved yet", the whole look, and **Approve look**. | e2e "never approved"; `test_never_approved_shows_the_whole_look_to_approve` |
| 8 | Edited since approval, for example in Settings' visual editor or by hand. | No diff: the user couldn't see what they were approving. | "Edited since you approved it (approved by …)", what changed (+/−), and Approve. | e2e "the agent asks in its own words"; `test_an_edit_since_approval_shows_what_changed` |
| 9 | The approval is for an older hash, and no copy of that version was kept (approved before this change). | No diff. | The approved text is found in git history and the diff is shown. | `test_an_older_approval_without_its_copy_is_found_in_git` |
| 10 | Another copy of the project, or a change that carries an older approved bible. | The gate refused even though that version was approved before. | Every approved hash counts (`also`), and a change's bible is judged against them. | `test_a_change_that_edits_the_look_is_what_art_shows_and_approves` |
| 11 | The chat was started from the phone. | The phone said "Waiting for the art direction to be approved at the editor (/art → Approve)". `art_approval` was editor-only, so the user couldn't do it away from the Mac. | Phone card **Review and approve**, then a sheet with why it waits, the diff, open sections and "Approve…", then a confirm row with Cancel focused. Needs `decide`, and is bound to the sha256 shown. The device name is recorded. | phone "look: a follow-only phone is told where to approve", "look: Review and approve shows why and what changed"; `test_only_a_paired_device_with_decide_approves_or_records_origins`; `test_approving_from_a_paired_phone_names_the_device` |
| 12 | The Remote helper hosts the chat (the app is closed), as opposed to the app hosting it. | Same as 11. | The same host path (`bridge/stdio.py` `approve_look`) for both. | `test_remote_host.py`, `test_remote_channel.py` |
| 13 | The look changed after the phone or sheet read it. | — | Refused: "changed since you saw it". It is never approved unseen. | `test_a_changed_look_is_never_approved_unseen` |
| 14 | Settings → Project → Art direction. | "Waiting for your approval" with "Review the look". | The reason, and a primary **Review and approve** button. | e2e "settings: the look's row" (both cases) |
| 15 | The registry's `approval_action` told agents "click Approve this version". No such button exists. | Agents sent the user to a button that wasn't there. | "Approve look", in /art, the chat card, Settings or the paired phone. Agents never approve. | `test_registry_mcp_workflows.py` |
| 16 | ACP and other agents put it differently ("re-approve the art bible", "art direction is unapproved", "bible.md needs approval"). | Words only. | All of these match `lib/asks.ts` (desktop) and `asksForLook` (phone). | e2e and `tests/remote_page/state.test.mjs` |

## Files with no recorded origin

| # | Case | What the user saw | Now shows | Test |
|---|---|---|---|---|
| 17 | Saving a model fails because files under `art/` have no recorded origin (`/setup` copied the files and left the originals unrecorded; files were dropped in by hand). | Words only. Nothing the user could do in the app. | Card **Record where they came from**, then a sheet that lists the files by folder, "References, not shipped with the game" (the default) or "My own files", a note, and a confirmation. Recorded `origin: human-import` with the note, in a change of its own, bound to the listing's hash. | e2e "the user records them"; `test_the_list_names_every_unrecorded_file`, `test_recording_them_clears_the_gate_as_one_change`, `test_a_list_that_changed_since_it_was_shown_is_refused` |
| 18 | The same, from the phone. | Nothing. | The same flow. Folders can be unticked (`subset`, and each file is checked again). Needs `decide`, and the device name is recorded. | phone "origin: the files are listed by folder…"; `test_a_paired_phone_records_with_its_name`, `test_a_subset_is_recorded_when_each_file_is_still_unrecorded` |
| 19 | Excluding the files from shipped content. | — | Joinery has no exclude mechanism. Recording them as references ("reference only, not shipped") is the user's statement; to really leave them out, move them out of `art/`. | — |

## Only the user's terminal

| # | Case | What the user saw | Now shows | Test |
|---|---|---|---|---|
| 20 | A Rule Zero stop (a generative service). The approval is terminal-only by design (ADR 0095). | A long stop message. On the phone, "the command above is the user's own approval". | Desktop: a card "Only you can approve this call" with the exact `joinery approve generation <target> --by <your name>`, where to run it (your own terminal), Copy, and no Approve button. Phone: the same command on the stop card, with "in your own terminal on the Mac". | e2e "a Rule Zero stop"; phone "stop: a Rule Zero stop names the user's own terminal command" |

## Still refused to agents

| # | Case | Test |
|---|---|---|
| 21 | An agent's shell runs `joinery bible --approve`, `joinery origin record`, or `joinery remote pair`, `confirm` or `scopes`. The hook denies these for every wired agent. The commands also refuse when they detect an agent. | `test_an_agents_shell_line_to_approve_is_still_denied`, `test_the_command_itself_refuses_an_agent`, `test_an_agent_is_refused_by_the_command`; `rs/crates/joinery-policy` `user_only_commands_are_denied` |
| 22 | Remote: an unpaired request, a watch- or chat-only device, a bad Origin or a missing CSRF header asks to approve or record. All are refused. | `test_only_a_paired_device_with_decide_approves_or_records_origins`, `test_the_users_own_acts_need_the_decide_scope` |
