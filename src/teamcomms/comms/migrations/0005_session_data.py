"""Give each session a data field; its first use is the connector release the session's receiver runs."""

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('teamcomms_comms', '0004_session_last_active_at'),
    ]

    operations = [
        # The database default lets the previous release keep registering sessions during a deployment.
        migrations.AddField(
            model_name='session',
            name='data',
            field=models.JSONField(blank=True, db_default={}, default=dict),
        ),
    ]
