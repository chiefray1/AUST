from __future__ import annotations

from typing import Any


class AppError(Exception):
    """Structured application error rendered as {detail: {code, message, fields?}}."""

    def __init__(self, status_code: int, code: str, message: str, fields: Any = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.fields = fields


def not_found(entity: str = "Resource") -> AppError:
    return AppError(404, "not_found", f"{entity} not found.")


def forbidden(message: str = "You do not have permission to perform this action.") -> AppError:
    return AppError(403, "forbidden", message)


def bad_request(message: str, code: str = "bad_request", fields: Any = None) -> AppError:
    return AppError(400, code, message, fields)


def conflict(message: str, code: str = "conflict", fields: Any = None) -> AppError:
    return AppError(409, code, message, fields)


def unprocessable(message: str, code: str = "unprocessable", fields: Any = None) -> AppError:
    return AppError(422, code, message, fields)
