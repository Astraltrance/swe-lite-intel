"""Regler som ska gälla i hela repot: låsta versioner, snäva rättigheter och ingen farlig kod."""
import datetime
import json
import re
import subprocess
import unittest
from pathlib import Path
from tests import rate_dates

ROOT = Path(__file__).resolve().parent.parent
FLOWS = {p.name: p.read_text() for p in (ROOT / ".github/workflows").glob("*.y*ml")}
WEB = {p.name: p.read_text() for p in (ROOT / "site").iterdir() if p.suffix in (".js", ".html", ".css")}

ON = "vars.SWE_LITE_PUBLISH == 'on'"
# Bara kod som klarat testerna får publiceras: nu, eller i en tidigare lyckad körning av exakt samma version.
TESTED = "(needs.test.result == 'success' || needs.test.result == 'skipped' && needs.check.outputs.tested == 'yes')"
REVIEWED = {
    "test.yml": ["run: python3 -m unittest -b", "run: python3 -m tests.rate_dates", "run: node --test tests/*.test.mjs",
                 "run: npm ci --ignore-scripts", "run: npx --no-install playwright test"],
    "publish.yml": ["if: github.event_name != 'schedule' || " + ON, "if: github.event_name == 'schedule'",
                    'run: n=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/publish.yml/runs?head_sha=$GITHUB_SHA&status=success&per_page=1" --jq .total_count) || n=0; if [ "$n" -gt 0 ]; then echo "tested=yes" >> "$GITHUB_OUTPUT"; fi',
                    "needs: check", "if: needs.check.outputs.tested != 'yes'",
                    "needs: [check, test]", "if: github.ref == 'refs/heads/main' && " + ON + " && !cancelled() && needs.check.result == 'success' && " + TESTED,
                    "run: python3 -m tests.rate_dates",
                    "run: python3 -m collector.build --out site/data --base-url https://astraltrance.github.io/swe-lite-intel ${{ inputs.fresh && '--fresh' || '' }}",
                    'run: sed -i "s/swe-lite-v1/swe-lite-${GITHUB_SHA:0:12}/" site/sw.js && grep -q "swe-lite-${GITHUB_SHA:0:12}" site/sw.js',
                    "needs: collect", "if: needs.collect.result == 'success' && !cancelled()"],
    "keepalive.yml": ["if: " + ON, "run: |"],
}


def jobs(flow):
    body = flow.split("\njobs:\n", 1)[1]
    parts = re.split(r"^  ([\w-]+):\n", body, flags=re.M)
    return dict(zip(parts[1::2], parts[2::2]))


class Workflows(unittest.TestCase):
    def test_expected_files(self):
        self.assertLessEqual({"test.yml", "publish.yml", "keepalive.yml"}, set(FLOWS))

    def test_actions_are_pinned(self):
        for name, flow in FLOWS.items():
            for use in re.findall(r"uses:\s*(.+)", flow):
                self.assertRegex(use, r"^(\./\.github/workflows/test\.yml|actions/[\w-]+@[0-9a-f]{40} # v[\d.]+)$", name)

    def test_permissions(self):
        allowed = {("publish.yml", "deploy"): {"pages: write", "id-token: write"}, ("keepalive.yml", "keepalive"): {"actions: write"}}
        for name, flow in FLOWS.items():
            head = flow.split("\njobs:\n")[0]
            self.assertRegex(head, r"(?m)^permissions:(\n  contents: read| \{\})$", name)
            self.assertNotIn("write", head, name)
            self.assertNotIn("write-all", flow, name)
            for job, text in jobs(flow).items():
                self.assertEqual(set(re.findall(r"[\w-]+: write\b", text)), allowed.get((name, job), set()), f"{name} {job}")
                if "uses: ./" not in text:
                    self.assertIn("timeout-minutes:", text, f"{name} {job}")

    def test_flows_are_exactly_the_reviewed_ones(self):
        """Ändras ett villkor, ett kommando eller en rättighet måste listan här ändras med avsikt."""
        for name, flow in FLOWS.items():
            code = [re.sub(r"^- ", "", x.strip()) for x in flow.splitlines() if not x.strip().startswith("#")]
            self.assertEqual([x for x in code if re.match(r"(if|run|needs|continue-on-error|shell|defaults)\b", x)], REVIEWED[name], name)
            self.assertNotRegex(flow, r"(?m)^\s*(- )?[\"'?{]|\\|always\(|secrets", name)  # inga andra skrivsätt som går förbi reglerna

    def test_no_secrets_and_no_untrusted_text_in_scripts(self):
        for name, flow in FLOWS.items():
            self.assertNotIn("secrets.", flow, name)
            self.assertNotIn("pull_request_target", flow, name)
            self.assertNotRegex(flow, r"\$\{\{\s*github\.(event\.|head_ref)", name)
            self.assertEqual(flow.count("actions/checkout@"), flow.count("persist-credentials: false"), name)

    def test_publishing_needs_tests_and_the_switch(self):
        publish = jobs(FLOWS["publish.yml"])
        self.assertIn("needs: [check, test]", publish["collect"])
        self.assertIn(TESTED, publish["collect"])
        self.assertRegex(publish["check"], r"permissions:\n      actions: read\n    outputs:")
        self.assertIn("vars.SWE_LITE_PUBLISH == 'on'", publish["collect"])
        self.assertIn("needs: collect", publish["deploy"])


class Site(unittest.TestCase):
    def test_no_dangerous_code(self):
        for name, text in WEB.items():
            self.assertNotRegex(text, r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|postMessage|importScripts", name)
            self.assertNotRegex(text, r"@import|\son\w+=\"|javascript:|\sstyle=\"|<script>|<style", name)

    def test_external_addresses_only_in_links(self):
        for name, text in WEB.items():
            rest = re.sub(r'<a href="https://[^"]+">', "", text).replace("http://www.w3.org/2000/svg", "")
            self.assertNotRegex(rest, r"https?://|['\"(]//", name)

    def test_same_policy_on_every_page(self):
        found = {re.search(r'Content-Security-Policy" content="([^"]+)"', t)[1] for n, t in WEB.items() if n.endswith(".html")}
        self.assertEqual(len(found), 1)
        self.assertNotIn("unsafe", found.pop())

    def test_offline_list_matches_the_files(self):
        shell = set(re.findall(r"'([^']+)'", re.search(r"SHELL = \[(.*?)\]", WEB["sw.js"], re.S)[1])) - {"./"}
        files = {p.relative_to(ROOT / "site").as_posix() for p in (ROOT / "site").rglob("*") if p.is_file() and "data" not in p.parts}
        self.assertEqual(files - shell, {"sw.js", "fonts/OFL.txt", "icon-180.png", "icon-192.png", "icon-512.png"})
        self.assertLessEqual(shell, files)


class Repo(unittest.TestCase):
    def test_data_is_never_committed(self):
        run = subprocess.run(["git", "check-ignore", "-q", "site/data/common.json"], cwd=ROOT)
        self.assertEqual(run.returncode, 0)
        self.assertEqual(subprocess.run(["git", "ls-files", "site/data"], cwd=ROOT, capture_output=True, text=True).stdout, "")

    def test_dependencies_are_exact_and_only_for_tests(self):
        package = json.loads((ROOT / "package.json").read_text())
        self.assertNotIn("dependencies", package)
        self.assertEqual(list(package["devDependencies"]), ["@playwright/test"])
        self.assertRegex(package["devDependencies"]["@playwright/test"], r"^\d+\.\d+\.\d+$")

    def test_rate_dates(self):
        dates = json.loads((ROOT / "site/rate-dates.json").read_text())
        self.assertEqual(dates, sorted(set(dates)))
        self.assertEqual(rate_dates.warning(dates, datetime.date.fromisoformat(dates[-1]) - datetime.timedelta(days=60)), "")
        self.assertIn("::warning::", rate_dates.warning(dates, datetime.date.fromisoformat(dates[-1]) - datetime.timedelta(days=59)))

    def test_lockfile_only_uses_npm_with_hashes(self):
        packages = json.loads((ROOT / "package-lock.json").read_text())["packages"]
        for name, item in packages.items():
            if name:
                self.assertRegex(item["resolved"], r"^https://registry\.npmjs\.org/", name)
                self.assertRegex(item["integrity"], r"^sha512-[A-Za-z0-9+/]{86}==$", name)
                self.assertNotIn("hasInstallScript", item, name)


if __name__ == "__main__":
    unittest.main()
