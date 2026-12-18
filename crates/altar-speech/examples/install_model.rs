//! Install a speech model from its downloaded release archive into a models folder, as the apps'
//! "install from file" does (only the model's own files are kept).
//!
//!   cargo run --release --example install_model -- <models folder> <archive.tar.bz2>

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [models, archive] = args.as_slice() else {
        eprintln!("usage: install_model <models folder> <archive.tar.bz2>");
        std::process::exit(2);
    };
    match altar_speech::install_model(std::path::Path::new(models), std::path::Path::new(archive)) {
        Ok(()) => println!("installed"),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
