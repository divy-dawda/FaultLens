import java.net.InetSocketAddress;
import com.sun.net.httpserver.HttpServer;

class Stock {
    public static void main(String[] args) throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/stock", request -> {
            request.sendResponseHeaders(503, -1);
            request.close();
        });
        server.start();
        System.out.println(server.getAddress().getPort());
    }
}
