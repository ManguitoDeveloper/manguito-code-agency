# Flows

## Main flow

```mermaid
sequenceDiagram
  participant User
  participant App
  participant Service
  User->>App: <action>
  App->>Service: <request>
  Service-->>App: <response>
  App-->>User: <result>
```

## States

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Working: <event>
  Working --> Done: <event>
  Working --> Failed: <event>
```
