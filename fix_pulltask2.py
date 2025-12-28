with open("/opt/workers/device_001/worker.js", "r") as f:
    content = f.read()

# Remove a correção anterior problemática
old = "if (res.data.success && res.data.task && res.data.task.task) return res.data.task.task; if (res.data.success && res.data.task) return res.data.task;"
new = "if (res.data.success && res.data.task) { if (res.data.task.task) return res.data.task.task; if (res.data.task.action) return res.data.task; } return null;"

content = content.replace(old, new)

with open("/opt/workers/device_001/worker.js", "w") as f:
    f.write(content)

print("OK - pullTask corrigido v2!")



