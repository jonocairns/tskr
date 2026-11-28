# Create Tskr tasks from Home Assistant

In Tskr, open **Household → Home Assistant** as an approver. Select a shared Quick log item such as **Empty the washer**, leave **Assignee** set to **Open** so anyone can pick it up, and choose **Create integration**. You can also select a household member when one person usually does the task.

Copy the credential into Home Assistant’s `secrets.yaml` when it appears. To change the task or assignee, revoke the old integration and create a new one. Revocation blocks all further deliveries with that credential. You can still complete tasks it already created.

In `secrets.yaml`, use your Tskr HTTPS address and replace `YOUR_CREDENTIAL` with the value you copied. Keep the `Bearer ` prefix.

```yaml
tskr_washer_url: "https://tskr.example.com/api/integrations/home-assistant/events"
tskr_washer_authorization: "Bearer YOUR_CREDENTIAL"
```

Use Home Assistant Core 2026.11.3 or later, which leaves header values out of RESTful Command debug logs. On older releases that log header values, keep debug logging for `homeassistant.components.rest_command` off. [Home Assistant Core 2026.11.3](https://github.com/home-assistant/core/blob/2026.11.3/homeassistant/components/rest_command/services.py#L93-L110)

Add the REST command to `configuration.yaml`. [Home Assistant RESTful Command](https://www.home-assistant.io/integrations/rest_command/)

```yaml
rest_command:
  tskr_washer_finished:
    url: !secret tskr_washer_url
    method: POST
    headers:
      Authorization: !secret tskr_washer_authorization
    content_type: "application/json"
    payload: >-
      {"eventId": {{ event_id | to_json }}}
```

Add this automation and substitute your washer's entity ID and exact state values. It runs when the washer switches from running to idle and stays idle for two minutes. The timestamp of the transition into idle, together with the washer entity ID, identifies that completed run. A retry should reuse the same `event_id`. If your washer reports its own cycle ID, you can use that in place of the timestamp. Home Assistant resets the two-minute wait if it restarts or reloads the automation. [Home Assistant state triggers](https://www.home-assistant.io/triggers/state/)

```yaml
alias: Add washer task to Tskr
triggers:
  - trigger: state
    entity_id: sensor.washer_state
    from: "running"
    to: "idle"
    for: "00:02:00"
actions:
  - variables:
      event_id: "{{ trigger.entity_id ~ ':' ~ trigger.to_state.last_changed.isoformat() }}"
  - action: rest_command.tskr_washer_finished
    data:
      event_id: "{{ event_id }}"
```

Restart Home Assistant to load the configuration. To test it, run `rest_command.tskr_washer_finished` from Home Assistant’s **Developer tools → Actions** with `event_id: washer-test-1`, then open **Tasks → To do** in Tskr. Repeat the same action to confirm it still points to one task. Change the event ID to simulate the next cycle. The person who completes the task gets the points under the usual approval rules.

The endpoint accepts JSON with a single `eventId` string of up to 200 characters. A new event returns HTTP 201 with `{"taskId":"…","replayed":false}`. A retry with the same credential and event ID returns HTTP 200 with the original task ID and `"replayed":true`, even after completion. HTTP 401 means the credential is invalid or revoked, 403 means the issuer no longer has household approver access, and 409 means the configured item or named assignee is unavailable for a new task. Configure any reverse proxy to keep authorization headers out of its logs.
