#[tokio::main]
async fn main() -> std::io::Result<()> {
    if braincode::relay() {
        return Ok(());
    }
    let listener = braincode::bind(std::env::var("BRAINCODE_PORT").ok().as_deref())?;
    println!(
        "BrainCode is listening at http://{}",
        listener.local_addr()?
    );
    braincode::serve(listener).await
}
