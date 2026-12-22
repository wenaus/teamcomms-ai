"""Record the connector release each session's receiver runs."""

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('teamcomms_comms', '0004_session_last_active_at'),
    ]

    operations = [
        # Database defaults let the previous release keep registering sessions during a deployment.
        migrations.AddField(
            model_name='session',
            name='connector_version',
            field=models.CharField(blank=True, db_default='', default='', max_length=40),
        ),
        migrations.AddField(
            model_name='session',
            name='connector_commit',
            field=models.CharField(blank=True, db_default='', default='', max_length=40),
        ),
    ]
