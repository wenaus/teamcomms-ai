# Scroll and TeamComms deployment

Develop the shared viewer, editor, Whiteboard and TeamComms service directly
on `teamcomms-ai/main`. Push each completed change there. TJAI and the SWF
monitor each select a full commit from that history. A deployment can keep
its current revision while development continues.

| Component | Where to edit and push | How the site selects the code |
|---|---|---|
| Shared browser and service | `teamcomms-ai/main` | Host pins below |
| [Personal Scroll](https://etaverse.com/tjai/scroll/) feed, permissions and integration | `tjai/master` | `requirements/base.txt` |
| [Development TeamComms](https://epic-devcloud.org/dev/teamcomms/) | Current `swf-monitor/infra/baseline-vNN` | `deploy/dev/revisions.json` |
| [Production TeamComms](https://epic-devcloud.org/prod/teamcomms/) | Same SWF baseline | `requirements.txt` and `pyproject.toml` must agree |
| Devcloud sign-in, proxy and message review | `swf-remote/main` on ec2dev | Separate development and production deploy scripts |

## Routine changes

1. Check the current branch and working tree. Coordinate overlapping edits,
   shared commits and deployment windows through TJAI. Fast-forward clean
   checkouts before editing. Keep mainline changes on the branches above.
   Use the regular checkouts under `~/github`. The deployment directories
   hold installed code.
2. Push shared changes first. Record the full commit with `git rev-parse HEAD`
   in teamcomms-ai. Update only the hosts that need the change. Keep the
   shared page compatible with both the personal and team feeds.
3. For a TJAI change, update the pin and any host code together on
   `tjai/master`. On ec2dev, from the clean TJAI checkout, run
   `git pull --ff-only && deploy/update_from_dev.sh`. Verify the affected
   action in personal Scroll. An already open tab needs one reload to pick
   up changed JavaScript.
4. For a team site change, set the development pin and push the SWF
   baseline. Follow `swf-monitor/docs/DEVELOPMENT_DEPLOYMENT.md` on
   pandaserver02. For a proxy change, deploy the pushed swf-remote main
   with `deploy/deploy-dev.sh` on ec2dev. Check the signed-in path through
   [development](https://epic-devcloud.org/dev/teamcomms/). Both sites use
   the same team records. A development publication or send reaches real
   recipients. [Private recordings and My board](dialog.md) use separate
   storage in development.

## Promoting a team change

Promote the verified TeamComms commit by updating both production pins,
installing that revision in the shared SWF environment and performing a
full monitor deployment. Follow `swf-monitor/docs/TEAMCOMMS.md` and
`docs/PRODUCTION_DEPLOYMENT.md`. Coordinate schema changes before deployment.
Changes to distributed connectors also need a
[versioned release](operations.md#release-inventory). A monitor deployment
alone leaves installed connectors at their current version.

Deploy any required swf-remote change on ec2dev with
`deploy/update_from_dev.sh`. Check the authenticated Whiteboard review
and message compose pages in production before moving TJAI links there.
The Whiteboard review runs in TeamComms. The message review runs in
swf-remote. Keep the old addresses usable for tabs with drafts in progress.

## Identifying a running revision

| Site | Evidence |
|---|---|
| TJAI | Read `vcs_info.commit_id` in the installed `teamcomms_ai-*.dist-info/direct_url.json` under `/var/www/tjai/.venv` on ec2dev. |
| SWF development | Read the DEV menu or `/data/wenauseic/swf-dev/current/revisions.json`. Match the running service's `X-SWF-Dev-Release` header to the release directory. |
| SWF production | Read the installed package's `direct_url.json` under `/opt/swf-monitor/current/.venv` on pandaserver02. |
| Devcloud development proxy | Read `X-SWF-Remote-Revision` on a response from `/dev/`. |

Compare each installed revision with its intended pin. Several service
commits can share the same connector version.
