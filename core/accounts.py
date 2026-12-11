"""Customer account: sign-up and sign-in by email, a profile with delivery details, own orders.

Sign-in uses a Django session: an HttpOnly cookie that JavaScript cannot read, so a script
cannot steal it. Every changing request is checked for CSRF (the frontend takes the key from
the csrftoken cookie). The login is the lower-cased email. The password can be changed in the
account or restored by a link from an email. Guessing is limited: a request limit per address
and an email lock after several wrong passwords.
"""

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import transaction
from django.utils import translation
from django.utils.decorators import method_decorator
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import generics, permissions, serializers, status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .i18n import _
from .models import Lead, Profile, SiteSettings
from .security import enforce_csrf

User = get_user_model()


def profile_of(user):
    profile, _created = Profile.objects.get_or_create(user=user)
    return profile


class AccountSerializer(serializers.Serializer):
    """Name and email come from the user, phone and address from Profile."""

    name = serializers.CharField(max_length=120)
    email = serializers.EmailField(read_only=True)
    phone = serializers.CharField(max_length=40, allow_blank=True, required=False)
    city = serializers.CharField(max_length=100, allow_blank=True, required=False)
    address = serializers.CharField(max_length=200, allow_blank=True, required=False)
    postcode = serializers.CharField(max_length=20, allow_blank=True, required=False)
    is_staff = serializers.BooleanField(read_only=True)

    def to_representation(self, user):
        profile = profile_of(user)
        return {
            "name": user.first_name,
            "email": user.email,
            "phone": profile.phone,
            "city": profile.city,
            "address": profile.address,
            "postcode": profile.postcode,
            # Staff see a link to the team panel. The server checks access anyway.
            "is_staff": user.is_staff,
        }

    def update(self, user, validated_data):
        if "name" in validated_data:
            user.first_name = validated_data["name"]
            user.save(update_fields=["first_name"])
        profile = profile_of(user)
        for field in ("phone", "city", "address", "postcode"):
            if field in validated_data:
                setattr(profile, field, validated_data[field])
        profile.save()
        return user


class RegisterSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, min_length=8, max_length=128)

    def validate_email(self, email):
        email = email.strip().lower()
        if User.objects.filter(username=email).exists():
            raise serializers.ValidationError(_("An account with this email already exists. Sign in."))
        return email

    def validate(self, attrs):
        try:
            validate_password(attrs["password"], User(username=attrs["email"], email=attrs["email"], first_name=attrs["name"]))
        except DjangoValidationError as error:
            raise serializers.ValidationError({"password": list(error.messages)})
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        user = User.objects.create_user(
            username=validated_data["email"], email=validated_data["email"],
            password=validated_data["password"], first_name=validated_data["name"],
        )
        Profile.objects.create(user=user)
        return user


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, max_length=128)


def lock_key(email):
    return f"login-failures:{email}"


class PasswordField(serializers.CharField):
    def __init__(self, **kwargs):
        super().__init__(write_only=True, max_length=128, trim_whitespace=False, **kwargs)


def check_new_password(password, user):
    try:
        validate_password(password, user)
    except DjangoValidationError as error:
        raise serializers.ValidationError({"password": list(error.messages)})


def account_response(request, user, code=status.HTTP_200_OK):
    return Response({"account": AccountSerializer(user).data}, status=code)


class AuthThrottled(APIView):
    """Sign-in, sign-up, password reset: CSRF is checked before sign-in too, attempts are limited."""

    permission_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        enforce_csrf(request)


@method_decorator(ensure_csrf_cookie, name="dispatch")
class SessionView(APIView):
    """Who is signed in (or null), plus the CSRF cookie for the next requests."""

    permission_classes = []

    def get(self, request):
        user = request.user
        return Response({"account": AccountSerializer(user).data if user.is_authenticated else None})


class RegisterView(AuthThrottled):
    throttle_scope = "register"

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        return account_response(request, user, status.HTTP_201_CREATED)


class LoginView(AuthThrottled):
    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip().lower()
        failures = cache.get(lock_key(email), 0)
        if failures >= settings.LOGIN_MAX_FAILURES:
            return Response(
                {"password": [_("Too many wrong attempts. Try again in {minutes} minutes or reset the password.")
                              .format(minutes=settings.LOGIN_LOCK_MINUTES)]},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )
        user = authenticate(request, username=email, password=serializer.validated_data["password"])
        if not user:
            cache.set(lock_key(email), failures + 1, settings.LOGIN_LOCK_MINUTES * 60)
            return Response({"password": [_("Wrong email or password.")]}, status=status.HTTP_400_BAD_REQUEST)
        cache.delete(lock_key(email))
        # login() issues a new session: an old session id, if someone saw it, stops working.
        login(request, user)
        return account_response(request, user)


class LogoutView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        logout(request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(generics.RetrieveUpdateAPIView):
    permission_classes = [permissions.IsAuthenticated]
    serializer_class = AccountSerializer
    http_method_names = ["get", "patch"]

    def get_object(self):
        return self.request.user


class PasswordChangeView(APIView):
    """Password change in the account. Other devices are signed out, this one stays."""

    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    def post(self, request):
        user = request.user
        if not user.check_password(request.data.get("old_password") or ""):
            return Response({"old_password": [_("Wrong current password.")]}, status=status.HTTP_400_BAD_REQUEST)
        field = PasswordField()
        password = field.run_validation(request.data.get("password"))
        check_new_password(password, user)
        user.set_password(password)
        user.save(update_fields=["password"])
        update_session_auth_hash(request, user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordResetView(AuthThrottled):
    """An email with a link for a new password. The answer is always the same, so it does not
    reveal whether an account with this email exists."""

    throttle_scope = "password_reset"

    def post(self, request):
        email = serializers.EmailField().run_validation(request.data.get("email")).strip().lower()
        user = User.objects.filter(username=email, is_active=True).first()
        if user and user.has_usable_password():
            uid = urlsafe_base64_encode(force_bytes(user.pk))
            token = default_token_generator.make_token(user)
            language = (translation.get_language() or settings.DEFAULT_LANGUAGE)[:2]
            prefix = "" if language == settings.DEFAULT_LANGUAGE else f"/{language}"
            link = f"{settings.SITE_URL}{prefix}/account/reset?uid={uid}&token={token}&lang={language}"
            hours = settings.PASSWORD_RESET_TIMEOUT // 3600
            greeting = _("Hello, {name}!").format(name=user.first_name) if user.first_name else _("Hello!")
            send_mail(
                subject=_("{site}: new password").format(site=SiteSettings.load().site_name),
                message="\n\n".join([
                    greeting,
                    _("To set a new password, open the link (it works for {hours} h):").format(hours=hours) + "\n" + link,
                    _("If you did not ask to change the password, just delete this email."),
                ]),
                from_email=None,
                recipient_list=[user.email],
                fail_silently=True,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


class PasswordResetConfirmView(AuthThrottled):
    def post(self, request):
        try:
            user = User.objects.get(pk=force_str(urlsafe_base64_decode(request.data.get("uid") or "")), is_active=True)
        except (User.DoesNotExist, ValueError, TypeError, OverflowError):
            user = None
        if not user or not default_token_generator.check_token(user, request.data.get("token") or ""):
            return Response({"token": [_("The link has expired or was already used. Request a new one.")]}, status=status.HTTP_400_BAD_REQUEST)
        password = PasswordField().run_validation(request.data.get("password"))
        check_new_password(password, user)
        user.set_password(password)
        user.save(update_fields=["password"])
        cache.delete(lock_key(user.username))
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        return account_response(request, user)


class MyLeadSerializer(serializers.ModelSerializer):
    service = serializers.SlugRelatedField(slug_field="slug", read_only=True)
    files = serializers.IntegerField(source="files.count", read_only=True)

    class Meta:
        model = Lead
        fields = ["id", "kind", "service", "status", "description", "delivery", "created_at", "files"]


class MyLeadsView(generics.ListAPIView):
    """Only own orders: the list comes from the signed-in user, no id is taken from the request."""

    permission_classes = [permissions.IsAuthenticated]
    serializer_class = MyLeadSerializer

    def get_queryset(self):
        return self.request.user.leads.prefetch_related("files")
