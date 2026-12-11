"""Task history: who changed what. Stored as an event code with parameters, so every reader
sees it in their own language (the panel renders it itself, the API gets `text`)."""

from datetime import date

from .i18n import _
from .models import Task, TaskComment

EVENTS = {
    "created": lambda p: _("created the task"),
    "assigned": lambda p: _("assigned to {name}").format(name=p.get("name", "")),
    "took": lambda p: _("took the task"),
    "unassigned": lambda p: _("removed the assignee"),
    "status": lambda p: _("status: {status}").format(status=Task.Status(p["value"]).label if p.get("value") in Task.Status.values else p.get("value", "")),
    "priority": lambda p: _("priority: {priority}").format(priority=Task.Priority(p["value"]).label if p.get("value") in Task.Priority.values else p.get("value", "")),
    "due": lambda p: _("due date: {date}").format(date=_format_date(p.get("date", ""))),
    "due_removed": lambda p: _("removed the due date"),
    "category": lambda p: _("category: {name}").format(name=p.get("name", "")),
    "category_removed": lambda p: _("removed the category"),
    "renamed": lambda p: _("renamed to “{title}”").format(title=p.get("title", "")),
    "attached": lambda p: _("attached: {names}").format(names=", ".join(p.get("names", []))),
    "file_deleted": lambda p: _("deleted the file: {name}").format(name=p.get("name", "")),
}


def _format_date(value: str) -> str:
    try:
        return date.fromisoformat(value).strftime("%d.%m.%Y")
    except ValueError:
        return value


def log(task, user, event, **params):
    TaskComment.objects.create(task=task, author=user, kind=TaskComment.Kind.EVENT, event=event, params=params)


def render(comment) -> str:
    """The text of a comment, or a history record in the current language."""
    if comment.kind != TaskComment.Kind.EVENT:
        return comment.text
    build = EVENTS.get(comment.event)
    return build(comment.params or {}) if build else comment.text or comment.event
