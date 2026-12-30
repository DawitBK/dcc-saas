# Group dashboard

## Endpoint

`GET /api/dashboard`

The dashboard has no single permission requirement because it is the home screen. Each section is filtered by the caller's permissions inside the service. It may include content counts, pending approvals, publishing counts, open incidents, registry gaps, and unread notifications.

`publishedLast7Days` counts real publications. The ones only the practice engine took are in `practiceLast7Days`, and the tile names them apart: "5 practice (not sent)".
