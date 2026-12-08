"""Regenerate and compile the widgets' catalogues in ``widgets/locale`` (docs/logbook.md).

Run with the frontend's venv from anywhere: ``python scripts/makemessages.py``.
The frontend's LOCALE_PATHS is emptied first: its ``website/locale`` would otherwise
claim every file under ``website/``, these included.
"""

import os
import sys
from pathlib import Path

WIDGETS = Path(__file__).resolve().parents[1]
LANGUAGES = ["hr", "de", "es", "fr", "zh_Hans", "uk", "pt_BR", "nl", "it", "pl", "ja", "ko", "id", "tr", "ru"]
IGNORE = ["node_modules/*", "*/node_modules/*", "*/tests/*", "tests/*", "*/coverage/*",
          "*.min.js", "*.bundle.js", "scripts/*", "docs/*"]


def main():
    sys.path.insert(0, str(WIDGETS.parent))
    os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings.automated_tests"
    import django
    from django.conf import settings
    from django.core.management import call_command

    django.setup()
    settings.LOCALE_PATHS = []
    os.chdir(WIDGETS)
    for domain in ("django", "djangojs"):
        call_command("makemessages", locale=LANGUAGES, domain=domain, no_obsolete=True,
                     ignore_patterns=IGNORE)
    call_command("compilemessages", locale=LANGUAGES, ignore_patterns=IGNORE)


if __name__ == "__main__":
    main()
