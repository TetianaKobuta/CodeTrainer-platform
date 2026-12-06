output "site_url" {
  description = "Адреса сайту CodeTrainer"
  value       = "https://${azurerm_public_ip.ip.fqdn}"
}

output "ssh_command" {
  description = "Команда для підключення до сервера"
  value       = "ssh ${var.admin_username}@${azurerm_public_ip.ip.ip_address}"
}
