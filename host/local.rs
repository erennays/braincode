use std::net::{Ipv4Addr, SocketAddrV4};

pub fn bind_address(port: Option<&str>) -> Result<SocketAddrV4, &'static str> {
    let port = port
        .unwrap_or("4317")
        .parse::<u16>()
        .map_err(|_| "BRAINCODE_PORT must be a number between 0 and 65535")?;
    Ok(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port))
}

pub fn accepts_host(host: &str, port: u16) -> bool {
    if port == 80 && (host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost")) {
        return true;
    }
    host == format!("127.0.0.1:{port}") || host.eq_ignore_ascii_case(&format!("localhost:{port}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_port_override_cannot_expose_the_service_to_the_network() {
        assert!(bind_address(Some("0.0.0.0:4321")).is_err());
        assert!(bind_address(Some("65536")).is_err());
        assert!(bind_address(Some("0")).unwrap().ip().is_loopback());
    }

    #[test]
    fn only_the_bound_loopback_host_and_port_are_accepted() {
        assert!(accepts_host("127.0.0.1", 80));
        assert!(!accepts_host("127.0.0.1", 4317));
        assert!(accepts_host("127.0.0.1:4317", 4317));
        assert!(accepts_host("localhost:4317", 4317));
        assert!(!accepts_host("localhost:9999", 4317));
        assert!(!accepts_host("localhost.example.org:4317", 4317));
        assert!(!accepts_host("192.168.1.1:4317", 4317));
    }
}
