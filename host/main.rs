#[tokio::main]
async fn main() -> std::io::Result<()> {
    let listener = braincode::bind(std::env::var("BRAINCODE_PORT").ok().as_deref())?;
    println!(
        "BrainCode is listening at http://{}",
        listener.local_addr()?
    );
    braincode::serve(listener).await
}
