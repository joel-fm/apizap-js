with open("/opt/workers/device_001/worker.js", "r") as f:
    content = f.read()

old = "if (res.data.success && res.data.task) return res.data.task;"
new = "if (res.data.success && res.data.task && res.data.task.task) return res.data.task.task; if (res.data.success && res.data.task) return res.data.task;"

content = content.replace(old, new)

with open("/opt/workers/device_001/worker.js", "w") as f:
    f.write(content)

print("OK - pullTask corrigido!")



