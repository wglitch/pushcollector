import http.client
import json
import os
import tempfile
import threading
import uuid

with tempfile.TemporaryDirectory() as tmp:
    os.environ.update(PC_DATA=tmp,PC_READ="r"*32,PC_WRITE="w"*32)
    import server
    httpd=server.ThreadingHTTPServer(("127.0.0.1",0),server.Handler)
    threading.Thread(target=httpd.serve_forever,daemon=True).start()

    def request(method,key,status,data=None):
        c=http.client.HTTPConnection(*httpd.server_address)
        c.request(method,"/api/pushes",json.dumps(data) if data else None,
                  {"Authorization":"Bearer "+key})
        r=c.getresponse()
        assert r.status==status
        return json.load(r)

    d=dict(id=str(uuid.uuid4()),package="test",title="Test",body="Ränta",received=1750000000000)
    request("GET",server.WRITE,401)
    request("POST",server.READ,401,d)
    request("POST",server.WRITE,400,{"bad":True})
    for _ in range(2):
        assert request("POST",server.WRITE,201,d)["id"]==d["id"]
    request("POST",server.WRITE,409,dict(d,body="Ändring"))
    assert request("GET",server.READ,200)==[d]
    httpd.shutdown()
