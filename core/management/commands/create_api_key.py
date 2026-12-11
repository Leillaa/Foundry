"""Create an /api/v1/ key without the admin (for example over ssh on the server):

    python manage.py create_api_key --user boss@example.com --name "Local agent"
    python manage.py create_api_key --user boss@example.com --name "Reports" --scopes stats,errors

The key is printed once. Turn it off or delete it in the admin, "API keys".
"""

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db.models import Q

from core.models import ApiKey


class Command(BaseCommand):
    help = "Create an API key for your program or agent"

    def add_arguments(self, parser):
        parser.add_argument("--user", required=True, help="Email or login of the staff member the key acts for")
        parser.add_argument("--name", required=True, help="Where the key is used")
        parser.add_argument("--scopes", default="all", help=f"Comma-separated: {', '.join(ApiKey.Scope.values)}. Default all")

    def handle(self, *args, **options):
        user = get_user_model().objects.filter(
            Q(email__iexact=options["user"]) | Q(username__iexact=options["user"]), is_staff=True, is_active=True,
        ).first()
        if user is None:
            raise CommandError("No such staff member (an active is_staff user is needed).")
        scopes = ApiKey.Scope.values if options["scopes"] == "all" else [item.strip() for item in options["scopes"].split(",") if item.strip()]
        unknown = set(scopes) - set(ApiKey.Scope.values)
        if unknown or not scopes:
            raise CommandError(f"Unknown scopes: {', '.join(sorted(unknown)) or '—'}. Allowed: {', '.join(ApiKey.Scope.values)}")
        key, raw = ApiKey.issue(name=options["name"], user=user, scopes=scopes)
        self.stdout.write(f"Key “{key.name}” ({', '.join(scopes)}). Copy it now, it is not shown again:\n\n{raw}\n")
