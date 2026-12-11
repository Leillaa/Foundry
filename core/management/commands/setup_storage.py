import json
import uuid

from botocore.exceptions import ClientError
from django.core.files.base import ContentFile
from django.core.files.storage import storages
from django.core.management.base import BaseCommand


def public_read_policy(bucket):
    return json.dumps(
        {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Principal": {"AWS": ["*"]},
                    "Action": ["s3:GetObject"],
                    "Resource": [f"arn:aws:s3:::{bucket}/*"],
                }
            ],
        }
    )


class Command(BaseCommand):
    help = "Creates the buckets in MinIO (or any S3), opens the public one for reading and checks writing to both."

    def handle(self, *args, **options):
        for alias in ("default", "private"):
            storage = storages[alias]
            client = storage.connection.meta.client
            bucket = storage.bucket_name
            try:
                client.head_bucket(Bucket=bucket)
            except ClientError:
                client.create_bucket(Bucket=bucket)
                self.stdout.write(f"Bucket {bucket} created")

            if alias == "default":
                client.put_bucket_policy(Bucket=bucket, Policy=public_read_policy(bucket))

            name = storage.save(f"healthcheck/{uuid.uuid4().hex}.txt", ContentFile(b"ok"))
            with storage.open(name) as stored:
                content = stored.read()
            storage.delete(name)
            if content != b"ok":
                raise RuntimeError(f"Bucket {bucket}: read back something other than was written")
            self.stdout.write(f"Bucket {bucket}: writing and reading work")

        self.stdout.write(self.style.SUCCESS("Done"))
